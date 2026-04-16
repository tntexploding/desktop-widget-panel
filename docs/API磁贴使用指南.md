# API 磁贴使用指南

API 磁贴可以从任意 HTTP 接口拉取 JSON 数据并显示在面板上。支持 GET/POST 请求、自定义请求头、嵌套数据路径提取、字段别名等功能。

---

## 基本用法

右键点击 API 磁贴，在设置面板中配置：

| 设置项 | 说明 | 示例 |
|--------|------|------|
| API 地址 | 接口 URL | `https://api.example.com/data` |
| 请求方法 | GET 或 POST | `GET` |
| 请求头 | JSON 格式的 HTTP 头 | `{"Authorization": "Bearer token123"}` |
| 请求体 | POST 时的请求体 | `{"city": "beijing"}` |
| 刷新间隔 | 自动刷新秒数 | `30` |
| 数据路径 | 从返回 JSON 中提取数据的路径 | `data.current` |
| 显示字段 | 要显示的字段名，逗号分隔 | `temp, humidity, wind` |
| 字段别名 | 字段的中文显示名 | `temp:温度, humidity:湿度` |

---

## 数据路径

很多 API 返回的数据是嵌套的，例如：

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

- 如果你想显示 `current` 下的字段，数据路径填 `data.current`
- 留空则使用根对象
- 支持数组索引：`data.list.0` 表示取数组第一个元素

---

## 字段别名

默认显示字段的原始 key 名。通过字段别名可以映射为更友好的名称：

```
temp:温度, humidity:湿度, wind_speed:风速
```

冒号左边是字段路径，右边是显示名称。

---

## 示例接口

### 1. 公共天气 API（wttr.in）

无需注册，直接使用：

- API 地址：`https://wttr.in/Beijing?format=j1`
- 数据路径：`current_condition.0`
- 显示字段：`temp_C, humidity, weatherDesc.0.value, windspeedKmph`
- 字段别名：`temp_C:温度°C, humidity:湿度%, weatherDesc.0.value:天气, windspeedKmph:风速km/h`
- 刷新间隔：`300`（5 分钟）

### 2. 随机用户 API（测试用）

- API 地址：`https://randomuser.me/api/`
- 数据路径：`results.0`
- 显示字段：`name.first, name.last, email, location.city, location.country`
- 字段别名：`name.first:名, name.last:姓, email:邮箱, location.city:城市, location.country:国家`
- 刷新间隔：`60`

### 3. GitHub 仓库信息

- API 地址：`https://api.github.com/repos/microsoft/vscode`
- 显示字段：`full_name, stargazers_count, forks_count, open_issues_count, language`
- 字段别名：`full_name:仓库, stargazers_count:Stars, forks_count:Forks, open_issues_count:Issues, language:语言`
- 刷新间隔：`300`

### 4. IP 信息查询

- API 地址：`https://ipapi.co/json/`
- 显示字段：`ip, city, region, country_name, org`
- 字段别名：`ip:IP 地址, city:城市, region:地区, country_name:国家, org:运营商`
- 刷新间隔：`3600`（1 小时）

### 5. 加密货币价格（CoinGecko）

- API 地址：`https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd,cny`
- 显示字段：`bitcoin.usd, bitcoin.cny, ethereum.usd, ethereum.cny`
- 字段别名：`bitcoin.usd:BTC/USD, bitcoin.cny:BTC/CNY, ethereum.usd:ETH/USD, ethereum.cny:ETH/CNY`
- 刷新间隔：`60`

---

## 自建 API 服务

如果你想展示自己的数据，可以搭建一个简单的本地 HTTP 服务。下面是一个 Node.js 示例：

```javascript
// api-server.js
// 运行: node api-server.js
const http = require('http');
const os = require('os');

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.url === '/status') {
    res.end(JSON.stringify({
      hostname: os.hostname(),
      platform: os.platform(),
      uptime_hours: Math.round(os.uptime() / 3600 * 10) / 10,
      cpu_count: os.cpus().length,
      total_mem_gb: Math.round(os.totalmem() / 1073741824 * 10) / 10,
      free_mem_gb: Math.round(os.freemem() / 1073741824 * 10) / 10,
      load_avg: os.loadavg()[0].toFixed(2),
    }));
  } else if (req.url === '/time') {
    const now = new Date();
    res.end(JSON.stringify({
      timestamp: now.toISOString(),
      unix: Math.floor(now.getTime() / 1000),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
  } else {
    res.end(JSON.stringify({
      message: '可用接口: /status, /time',
    }));
  }
});

server.listen(3456, () => {
  console.log('API 服务运行在 http://localhost:3456');
});
```

配置磁贴：
- API 地址：`http://localhost:3456/status`
- 显示字段：`hostname, uptime_hours, cpu_count, total_mem_gb, free_mem_gb`
- 字段别名：`hostname:主机名, uptime_hours:运行时间(h), cpu_count:CPU 核心, total_mem_gb:总内存GB, free_mem_gb:空闲内存GB`

---

## 注意事项

1. **跨域限制**：Electron 环境下通常没有 CORS 限制，但如果在浏览器中开发调试，部分 API 可能会被浏览器拦截
2. **请求频率**：请合理设置刷新间隔，避免触发 API 的速率限制
3. **数据格式**：目前仅支持返回 JSON 格式的接口
4. **数组数据**：如果接口返回数组，默认显示第一条数据的字段
5. **认证接口**：需要认证的 API 可以在请求头中配置 Token，格式为 `{"Authorization": "Bearer your-token"}`