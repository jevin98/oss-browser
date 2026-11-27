// Run with: node tools/test-upload-settings.js (no OSS credentials required).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');

function loadFactory(file, dependencies, globals) {
  let result;
  const angular = {
    module: () => ({
      factory: (name, definition) => {
        result = definition[definition.length - 1].apply(null,
          definition.slice(0, -1).map(name => dependencies[name]));
      }
    }),
    forEach: (items, callback) => items.forEach(callback)
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'),
    Object.assign({ angular, require, console }, globals), { filename: file });
  return result;
}

const values = {};
const localStorage = {
  getItem: key => Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null,
  setItem: (key, value) => { values[key] = String(value); }
};
function loadSettings() {
  return loadFactory('app/components/services/settings.js', {}, { localStorage });
}
const settings = loadSettings();

function createManager(savedJobs) {
  const folders = [];
  const timeout = callback => setImmediate(callback);
  const fakeFs = {
    existsSync: () => true,
    readFileSync: () => JSON.stringify(savedJobs || []),
    statSync: file => ({ isDirectory: () => path.basename(file) === 'batch' }),
    readdir: (file, callback) => callback(null, ['photo.jpg', 'README', '.env'])
  };
  function Store() {}
  Store.prototype.createUploadJob = options => {
    const job = Object.assign(new EventEmitter(), options);
    job.status = options.status || 'waiting';
    job.start = () => { job.status = 'running'; };
    job.stop = () => { job.status = 'stopped'; };
    return job;
  };
  const scope = { lists: {}, currentInfo: {}, calcTotalProg: () => {} };
  const manager = loadFactory('app/components/services/oss-upload-manager.js', {
    $timeout: timeout,
    AuthInfo: { get: () => ({ id: 'test' }) },
    settingsSvs: settings,
    safeApply: () => {},
    DelayDone: { delayRun: () => {} },
    ossSvs2: {
      getOssEndpoint: () => 'https://example.invalid',
      createFolder: (region, bucket, key) => {
        folders.push(key);
        return Promise.resolve();
      }
    }
  }, {
    require: name => name === './node/ossstore' ? Store : name === 'fs' ? fakeFs : require(name)
  });
  manager.init(scope);
  return { manager, jobs: scope.lists.uploadJobList, folders };
}

function upload(fixture, files, key) {
  return new Promise(resolve => fixture.manager.createUploadJobs(files,
    { bucket: 'test', region: 'test', key: key || '' }, resolve));
}

async function main() {
  assert.strictEqual(settings.uploadFileNameHash.get(), 1);
  settings.uploadFileNameHash.set(0);
  assert.strictEqual(loadSettings().uploadFileNameHash.get(), 0);
  settings.uploadFileNameHash.set(1);
  assert.strictEqual(loadSettings().uploadFileNameHash.get(), 1);

  assert.strictEqual(settings.maxUploadJobCount.get(), 3);
  for (const count of [1, 20, 50, 100]) {
    settings.maxUploadJobCount.set(count);
    assert.strictEqual(loadSettings().maxUploadJobCount.get(), count);
  }
  for (const invalid of [0, -1, 101, 1.5, NaN, Infinity, undefined, '20abc', '']) {
    settings.maxUploadJobCount.set(invalid);
    assert.strictEqual(settings.maxUploadJobCount.get(), 100);
    localStorage.setItem('maxUploadJobCount', invalid);
    assert.strictEqual(settings.maxUploadJobCount.get(), 3);
    settings.maxUploadJobCount.set(100);
  }

  const hashed = createManager();
  const localFile = path.resolve('photo.jpg');
  await upload(hashed, [localFile], 'photo.jpg/archive/');
  assert(/^photo\.jpg\/archive\/photo_[a-f0-9]{6}\.jpg$/.test(hashed.jobs[0].to.key));
  assert.strictEqual(hashed.jobs[0].from.path, localFile);
  assert.strictEqual(hashed.jobs[0].from.name, 'photo.jpg');

  // A settings change during directory traversal must not split naming rules.
  const batch = createManager();
  const pending = upload(batch, [path.resolve('batch')], 'prefix');
  settings.uploadFileNameHash.set(0);
  await pending;
  assert.deepStrictEqual(batch.folders, ['prefix/batch/']);
  assert(/^prefix\/batch\/photo_[a-f0-9]{6}\.jpg$/.test(batch.jobs[0].to.key));
  assert(/^prefix\/batch\/README_[a-f0-9]{6}$/.test(batch.jobs[1].to.key));
  assert(/^prefix\/batch\/\.env_[a-f0-9]{6}$/.test(batch.jobs[2].to.key));

  const plain = createManager();
  await upload(plain, [path.resolve('batch')], 'prefix');
  assert.deepStrictEqual(Array.from(plain.jobs, job => job.to.key),
    ['prefix/batch/photo.jpg', 'prefix/batch/README', 'prefix/batch/.env']);
  await upload(plain, [localFile], 'photo.jpg/archive/');
  assert.strictEqual(plain.jobs[3].to.key, 'photo.jpg/archive/photo.jpg');

  // Restoring an existing task must preserve its original target key.
  const restored = createManager([{
    from: { path: localFile, name: 'photo.jpg' },
    to: { bucket: 'test', key: 'photo_abcdef.jpg' }, status: 'stopped'
  }]);
  assert.strictEqual(restored.jobs[0].to.key, 'photo_abcdef.jpg');

  const concurrent = createManager();
  const files = Array.from({ length: 105 }, (_, i) => path.resolve('file' + i));
  await upload(concurrent, files);
  const running = () => concurrent.jobs.filter(job => job.status === 'running').length;
  assert.strictEqual(running(), 100);
  concurrent.jobs[0].status = 'finished';
  concurrent.jobs[0].emit('complete');
  assert.strictEqual(running(), 100);
  assert.strictEqual(concurrent.jobs[100].status, 'running');
  settings.maxUploadJobCount.set(20);
  concurrent.jobs[1].status = 'finished';
  concurrent.jobs[1].emit('complete');
  assert.strictEqual(running(), 99);
  assert.strictEqual(concurrent.jobs[101].status, 'waiting');
  console.log('PASS: settings persistence and validation, hash naming, batch consistency, task restore, and 100 concurrent uploads');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
