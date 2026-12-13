# EverSpark Forge Plugins

[EverSpark Forge](https://github.com/jhinforge/EverSpark-Forge) 的独立插件仓库。在 EverSpark Forge 客户端的「设置 → 插件」中可以下载和更新绘图模型管理插件。

## 插件

| 插件 | 用途 | 状态 |
| --- | --- | --- |
| 绘图模型管理 | 浏览 LoRA 和 Checkpoints 的笔记及预览图、重建缩略图和录入 LoRA。 | 可安装 |

## LoRA 脚本目录配置

复制 [lora-config.example.json](lora-config.example.json) 为 `lora-config.json`，填写四个目录。支持绝对路径，或相对于配置文件的路径。也可以用环境变量 `LORA_PLUGIN_CONFIG` 指定配置文件位置。

| 配置项 | 放什么 |
| --- | --- |
| `notes_dir` | 按分类存放 LoRA Markdown 笔记 |
| `previews_dir` | 正式归档的原预览图 |
| `thumbnails_dir` | 面板使用的 JPEG 缩略图缓存 |
| `temp_dir` | 待录入 JSON、`previews/` 下待审核的图片、`staging/` 下的入库暂存文件和 `models/` 下暂存的权重 |

接入已有 Obsidian 库时，可指定 `vault_root` 并让前三项指向原目录。库内笔记继续使用 Vault 相对路径计算缓存文件名，库内原图继续使用 Obsidian 图片链接。独立目录可以省略 `vault_root`，新笔记使用普通 Markdown 图片链接。历史 Obsidian 面板仍按自己的 Vault 和面板内的缓存目录设置读取数据。

手动录入时，把本次要归档的图片放入配置中 `temp_dir` 的 `previews/` 子目录。录入成功后会清理这批临时图片。手动录入、Civitai 录入、全量缩略图重建和 Pod 清单导出及重置共用这套配置。未创建配置时，这些脚本继续使用原来的 Windows 路径。

## 在客户端录入 LoRA

安装绘图模型管理插件后，点面板右上角的「录入 LoRA」。可以手动填写并选择本地预览图，也可以从 Civitai 抓取资料、选择预览图再入库。Civitai 使用面板设置里保存的 API Key。已配置的笔记、原图、缩略图和临时目录会直接用于入库。

## Checkpoints 面板与缩略图重建

在插件设置分别指定 Checkpoints 的 Markdown 笔记、原预览图、缩略图缓存和临时目录。可以只配置 LoRA 或 Checkpoints，也可以同时使用两套目录。Checkpoints 从已有笔记读取模型资料，按分类、模型名排序，详情可查看多张原图及正反提示词。

两个标签页都提供「重建缩略图」。重建读取当前库的首张可用原图，使用该库的临时目录和缩略图目录。若某张原图无法生成缩略图，已有缓存会保留。已安装 Pillow 时优先用它；Windows 没有 Pillow 时使用系统图片解码器。

## 上传模型权重

在客户端的「云端存储」启用已导入的 rclone 连接，然后在绘图模型管理的「模型上传设置」为 LoRA 和 Checkpoints 分别填写连接和桶内目录。这需要同时支持模型上传的客户端版本。

已有模型可在详情的「更多操作」上传本地权重。带 Civitai 模型链接的条目也可从 Civitai 下载并归档。LoRA 录入时可直接选择入库并上传，手动录入从本地选文件，Civitai 导入按抓取的版本下载。上传支持 `.safetensors` 和 `.ckpt`，归档时使用笔记文件名。远端内容校验通过后会清理 Civitai 临时文件，本地手选文件始终保留。
