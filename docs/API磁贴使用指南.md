# API 磁贴使用指南

> 旧产品入口参考：本文描述保留的网格磁贴代码和历史操作。1.0.0 默认使用 Attention Spine，不提供右下角 `+` 添加磁贴入口；新功能与迁移需独立明确范围。当前操作和维护状态见[README](../README.md)及[本地稳定版与维护边界](本地稳定版与维护边界.md)。

API 数据磁贴用于定时拉取 HTTP JSON 接口，并将选定字段显示在桌面面板中。请求由 React 渲染进程中的浏览器 `fetch` 发起。

## 添加磁贴

1. 点击面板右下角 `+`。
2. 选择 `API 数据`。
3. 右键新磁贴，配置请求和数据显示方式。

未填写 API 地址时，磁贴会显示“未配置 API 地址”。

## 配置项

| 设置项 | 说明 | 示例 |
|--------|------|------|
| API 地址 | JSON 接口 URL | `http://localhost:3456/system` |
| 请求方法 | `GET` 或 `POST` | `GET` |
| 请求头 | JSON 对象格式的 HTTP Header | `{"Authorization":"Bearer token"}` |
| 请求体 | `POST` 时原样发送的文本 | `{"message":"hello"}` |
| 刷新间隔 | 自动刷新秒数，界面范围为 5 到 3600 秒 | `30` |
| 数据路径 | 从响应 JSON 中提取子对象或数组 | `data.0` |
| 显示字段 | 逗号分隔的字段路径 | `hostname, uptime_hours` |
| 字段别名 | `字段路径:显示名称`，逗号分隔 | `hostname:主机名, uptime_hours:运行时间` |

如果 `POST` 请求没有显式提供 `Content-Type`，磁贴会自动添加 `application/json`。

## 数据提取规则

### 嵌套对象

接口返回：

```json
{
  "code": 200,
  "data": {
    "current": {
      "temp": 25,
      "humidity": 60
    }
  }
}
```

可以设置：

```text
数据路径: data.current
显示字段: temp, humidity
字段别名: temp:温度, humidity:湿度
```

### 数组索引

路径使用英文句点分隔，也支持数组索引：

```text
data.0
results.0.name.first
weatherDesc.0.value
```

### 返回数组

数据路径提取结果为数组时，磁贴会显示数组总数，并使用第一项渲染字段。

### 自动字段

没有设置“显示字段”时：

- 对象：显示前 8 个一级字段。
- 数组：使用第一项，再显示该对象前 8 个一级字段。
- 基本类型：直接居中显示值。

对象值会通过 `JSON.stringify` 显示。数字最多保留两位小数；布尔值显示为 `✓` 或 `✗`。

## 仓库内示例服务

项目已经提供本地示例服务：

```bash
node examples/api-server.js
```

服务默认监听 `http://localhost:3456`，并允许跨域请求。

| 方法 | 地址 | 用途 |
|------|------|------|
| GET | `/system` | 当前计算机基础信息 |
| GET | `/sensors` | 随机生成的传感器数据 |
| GET | `/services` | 嵌套数组示例 |
| GET | `/project` | 随机生成的项目统计 |
| GET | `/time` | 当前时间 |
| POST | `/echo` | 回显请求体 |

### 示例一：系统信息

```text
API 地址: http://localhost:3456/system
请求方法: GET
显示字段: hostname, platform, uptime_hours, cpu_count, total_mem_gb, free_mem_gb
字段别名: hostname:主机名, platform:平台, uptime_hours:运行时间(h), cpu_count:CPU 核心, total_mem_gb:总内存GB, free_mem_gb:空闲内存GB
刷新间隔: 30
```

### 示例二：传感器数据

```text
API 地址: http://localhost:3456/sensors
请求方法: GET
显示字段: temperature, humidity, pressure, light, noise_db
字段别名: temperature:温度°C, humidity:湿度%, pressure:气压hPa, light:光照lux, noise_db:噪音dB
刷新间隔: 10
```

### 示例三：嵌套数组

`/services` 返回 `{ code, data, total }`，其中 `data` 是服务数组。

```text
API 地址: http://localhost:3456/services
请求方法: GET
数据路径: data
显示字段: name, status, uptime_min, cpu, mem_mb
字段别名: name:服务, status:状态, uptime_min:运行(min), cpu:CPU%, mem_mb:内存MB
刷新间隔: 30
```

磁贴会显示服务总数，并展示第一条服务记录。

### 示例四：POST 回显

```text
API 地址: http://localhost:3456/echo
请求方法: POST
请求体: {"message":"hello","count":42}
显示字段: received_at, your_message, your_count, body_size
字段别名: received_at:接收时间, your_message:消息, your_count:数值, body_size:请求体长度
刷新间隔: 30
```

## 外部接口

外部 JSON API 也可以使用，但接口可用性、认证方式、速率限制和字段结构由服务提供方决定。配置前应先在浏览器或命令行中确认响应格式，并根据需要提供允许跨域访问的服务端配置。

## 错误处理

| 场景 | 磁贴行为 |
|------|----------|
| URL 未配置 | 显示“未配置 API 地址” |
| HTTP 状态不是 2xx | 显示状态码和状态文本 |
| 响应不是 JSON | 显示请求失败信息 |
| 数据路径不存在 | 显示“路径未找到数据” |
| 请求头不是合法 JSON | 当前版本会忽略该请求头配置 |

## 注意事项

1. **跨域访问**：请求由 Chromium 的 `fetch` 发起，目标服务需要允许当前来源或使用合适的 CORS 配置。仓库内示例服务已经设置 `Access-Control-Allow-Origin: *`。
2. **敏感信息**：请求头和请求体会随磁贴配置写入本地 JSON。不要在共享计算机上保存不应落盘的 Token。
3. **请求频率**：合理设置刷新间隔，避免触发外部接口限流。
4. **数据规模**：磁贴适合展示摘要字段，不适合直接渲染大型 JSON。
5. **超时控制**：当前版本没有自定义请求超时配置。
