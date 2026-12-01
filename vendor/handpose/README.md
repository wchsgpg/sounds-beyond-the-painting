# HandPose 本地依赖

- `ml5.min.js` 为 npm 发布的 ml5.js 1.4.0 浏览器构建，保留发布版文件。 [标记版本源码](https://github.com/ml5js/ml5-next-gen/tree/v1.4.0) · [许可证](ML5-LICENSE.md)
- `detector/` 和 `landmark/` 分别包含 MediaPipe Hands 的 TensorFlow.js detector Lite v1 与 landmark Lite v1。各包含一个 graph manifest 和一个权重文件。 [MediaPipe 模型发布页](https://www.kaggle.com/models/mediapipe/handpose-3d) · [TensorFlow.js 模型实现与许可证](https://github.com/tensorflow/tfjs-models/tree/master/hand-pose-detection)

应用为这两个模型显式提供本地 `model.json` 地址。浏览器从相同本地服务加载 JavaScript、模型和权重。ml5 1.4.0 在非 p5.js 页面使用异步的 `await ml5.handPose(options)` 初始化。
