# AutoDL Keeper

AutoDL 普通容器保活工具。GitHub Actions 负责无人值守的定时检查与保活；Edge 扩展使用当前浏览器已登录的 AutoDL 页面查看实例，也可手动逐台无卡开关机。

## Edge 扩展：免手动输入网页令牌

1. 在 Edge 打开 `edge://extensions/`，开启「开发人员模式」，将本项目的 `edge_extension` 文件夹加载为解压缩扩展。更新后请点「重新加载」。
2. 在同一个 Edge 中登录 AutoDL，打开 `https://www.autodl.com/console/instance/list`，取消筛选，确保全部普通容器实例显示在当前页。
3. 点击 AutoDL Keeper 图标。扩展直接读取该页面，不需要输入令牌，也不需要运行 `keeper_web.py`。
4. 如需手动操作，勾选已关机的实例并确认。扩展只使用页面中明确写有「无卡开机」的入口；找不到时会停止，不会点击普通「开机」。开机后会确认页面显示无卡运行，再请求关机并确认已关机。操作期间保持 Edge 和 AutoDL 页面打开；失败时立即到 AutoDL 控制台检查，避免实例持续计费。

这个浏览器模式依赖已登录的网页及当前可见表格。若 AutoDL 改动页面布局、分页或按钮名称，扩展会停止并提示，而不会猜测按钮。浏览器关闭、退出登录或标签页关闭后，本机模式不能继续操作。扩展的本机手动批次不会改变 GitHub Actions 的执行计划。

## GitHub Actions：无人值守定时保活

云端运行器不能复用电脑浏览器的登录会话，因此仍需仓库 Secret `AUTHORIZATION`。它只保存于 GitHub Actions Secret，不写入仓库代码。工作流每 6 小时检查一次；对连续关机达到 8 天或距估算释放时间不超过 72 小时的已关机实例，逐台无卡开机、确认状态后关机。GitHub 的定时任务可能延迟；检查执行结果请到仓库的 **Actions → AutoDL Keeper**。首次手动触发可勾选「仅检查实例和保活条件」。

## 旧版本地服务

`keeper_web.py`、`keeper_schedule.py` 和 `enable_keeper_startup.ps1` 是旧版本地服务组件。新版 Edge 扩展不调用它们；若继续运行旧本机自动保活，应确认不会与 GitHub Actions 同时操作同一实例。本机保存的令牌与 GitHub Secret 独立管理。

AutoDL 无卡模式可能计费。实际释放时间和续期效果以 AutoDL 控制台为准。
