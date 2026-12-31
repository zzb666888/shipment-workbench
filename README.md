# 进发货工作台 shipment-workbench

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/zzb666888/shipment-workbench?style=social)](https://github.com/zzb666888/shipment-workbench/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/zzb666888/shipment-workbench)](https://github.com/zzb666888/shipment-workbench/issues)

面向钢结构/建材小团队的本地进发货台账工作台：单据图片识别（本地 OCR + 规则）、
进货/发货/来料/焊材/涂料/气体分类入账、Excel 原表追加与发货相册、手机端配对同步与离线录单。

> 本仓库为脱敏开源版：公司名、供方名已改为示例；真实台账数据、单据原件、数据库、
> 证书与本地模型均未包含。内置的涂料价格表与供方示例名请按自己业务修改
> （`excel_books.py` 的 `PRICES`、`supplier_review.py` 的 `_KNOWN`/`_SELF`）。

## 运行环境

- Windows 10/11，Python 3.11+
- 安装依赖：`pip install -r requirements.txt`（识别/手机/WPS 相关按需装）
- 启动：双击 `启动工作台.cmd`，或 `python -X utf8 -B server.py`，浏览器打开 http://127.0.0.1:18726/

## 首次使用说明

- `data.js`、数据库、单据原件、自动备份等运行时数据会在本地生成，已在 `.gitignore` 中排除，切勿提交。
- 发货相册需要自备 `发货单模板.xlsx` 放在工作台目录（仓库未包含模板）。
- 手机配对（`pocket/` + `pocket_gateway.py`）会在本地生成自签证书到 `手机连接/`，
  证书与配对密钥只存本机，切勿提交或外传。配置网络可运行 `配置手机网络.cmd`（需管理员）。
- 本地视觉/对话助手（`vision_engine.py`、`chat_engine.py`）需要自备本地模型与运行时，
  放在 `本地助手/` 目录，仓库未包含模型文件；不用可忽略，识别走本地 OCR。
- 可选环境变量：`SHIPMENT_PYTHON`（WPS 验证子进程用的 Python 路径）、
  `SHIPMENT_BACKUP_DIR`（进货单备份目录）。
- 详细操作见 `使用说明.txt`。

## 测试

```
python -m unittest discover -p "test_*.py"
```

## License

MIT


## 反馈与贡献
- 试用中遇到问题：欢迎提 Issue，请附输入示例、期望结果和实际结果（注意打码客户/项目信息）。
- 想要新功能：提 Issue 说明使用场景；有代码改进欢迎 PR。
- 如果这个工具帮到了你，欢迎 Star 让更多同行看到。
