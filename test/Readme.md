# test

## 上传设置回归检查

运行 `node tools/test-upload-settings.js`，无需安装依赖或配置 OSS 账号。检查 hash 开关持久化、文件和目录命名、批次设置一致性、恢复任务路径以及 100 个并发任务的调度。此检查使用模拟上传任务，不测量真实网络吞吐量。

## 使用到的测试框架

[spectron](https://github.com/electron/spectron#application-api)

[AVA](https://github.com/avajs/ava)

## 启动测试

- 1. 之前需要先 build

```
npm run linux64   # scope: linux64, mac or win64
```

- 2. 然后先打开，填入有效 AK，登录一遍。然后关闭应用。

- 3. 开始测试：

```
npm test
```

## 帮助文档

[selectors](http://webdriver.io/guide/usage/selectors.html)
