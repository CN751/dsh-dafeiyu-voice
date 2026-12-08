# 大肥鱼语音 · DSH 插件

把本机日语语音服务接成三个 DSH 工具：

- `voice_speak`：合成一句台词，保存 wav/mp3，默认本机播放
- `voice_status`：探活、声线、缓存
- `voice_voices`：列出可用日语声线
- `voice_server`：查看/拉起 `tts-server.py`

## 配置

插件行默认配置：

```yaml
ttsUrl: http://127.0.0.1:61988
voice: ja-JP-NanamiNeural
play: true
serviceScript: ''   # 可选：tts-server.py 绝对路径，配合 autoStart
autoStart: false
```

## 依赖

- 本机语音服务：仓库根目录 `voice/tts-server.py`（需要 `edge-tts`），或你自己已有的 61988 服务
- GPT-SoVITS 可选；没有时服务会走预录/edge/克隆链
- 不包含任何音频、模型、GPT-SoVITS 权重

## 限制

- 单句最多 160 字（服务端限制）
- 播放是 fire-and-forget：工具返回时音频可能刚开始播
- Windows 以外只合成不播放
