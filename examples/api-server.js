/**
 * 示例 API 服务器
 * 运行: node examples/api-server.js
 * 提供多个示例接口供 API 磁贴使用
 */
const http = require('http');
const os = require('os');

const PORT = 3456;

// 模拟传感器数据
function getSensorData() {
  return {
    temperature: Math.round((20 + Math.random() * 15) * 10) / 10,
    humidity: Math.round(40 + Math.random() * 40),
    pressure: Math.round((1000 + Math.random() * 30) * 10) / 10,
    light: Math.round(200 + Math.random() * 800),
    noise_db: Math.round((30 + Math.random() * 40) * 10) / 10,
  };
}

// 模拟服务状态
function getServiceStatus() {
  const services = ['Web 服务', '数据库', '缓存', '消息队列', '定时任务'];
  return services.map((name) => ({
    name,
    status: Math.random() > 0.1 ? 'running' : 'stopped',
    uptime_min: Math.round(Math.random() * 10000),
    cpu: Math.round(Math.random() * 30 * 10) / 10,
    mem_mb: Math.round(Math.random() * 512),
  }));
}

// 模拟项目统计
function getProjectStats() {
  return {
    total_commits: Math.round(1200 + Math.random() * 50),
    open_issues: Math.round(Math.random() * 30),
    closed_issues: Math.round(200 + Math.random() * 20),
    pull_requests: Math.round(Math.random() * 10),
    contributors: 8,
    last_build: Math.random() > 0.2 ? 'success' : 'failed',
    coverage: Math.round((75 + Math.random() * 20) * 10) / 10,
  };
}

const server = http.createServer((req, res) => {
  // CORS 头
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url?.split('?')[0];

  switch (url) {
    // ===== 系统状态 =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/system
    //   显示字段: hostname, uptime_hours, cpu_count, total_mem_gb, free_mem_gb, load_avg
    //   字段别名: hostname:主机名, uptime_hours:运行时间(h), cpu_count:CPU核心, total_mem_gb:总内存GB, free_mem_gb:空闲内存GB, load_avg:负载
    case '/system':
      res.end(JSON.stringify({
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        uptime_hours: Math.round(os.uptime() / 3600 * 10) / 10,
        cpu_count: os.cpus().length,
        cpu_model: os.cpus()[0]?.model || 'unknown',
        total_mem_gb: Math.round(os.totalmem() / 1073741824 * 10) / 10,
        free_mem_gb: Math.round(os.freemem() / 1073741824 * 10) / 10,
        load_avg: os.loadavg()[0]?.toFixed(2) ?? '0',
      }));
      break;

    // ===== 传感器数据（模拟） =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/sensors
    //   显示字段: temperature, humidity, pressure, light, noise_db
    //   字段别名: temperature:温度°C, humidity:湿度%, pressure:气压hPa, light:光照lux, noise_db:噪音dB
    //   刷新间隔: 10
    case '/sensors':
      res.end(JSON.stringify(getSensorData()));
      break;

    // ===== 服务状态（嵌套数据示例） =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/services
    //   数据路径: data.0
    //   显示字段: name, status, uptime_min, cpu, mem_mb
    //   字段别名: name:服务, status:状态, uptime_min:运行(min), cpu:CPU%, mem_mb:内存MB
    case '/services':
      res.end(JSON.stringify({
        code: 200,
        data: getServiceStatus(),
        total: 5,
      }));
      break;

    // ===== 项目统计 =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/project
    //   显示字段: total_commits, open_issues, pull_requests, last_build, coverage
    //   字段别名: total_commits:总提交, open_issues:待处理, pull_requests:PR, last_build:构建状态, coverage:覆盖率%
    case '/project':
      res.end(JSON.stringify(getProjectStats()));
      break;

    // ===== 时间 =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/time
    //   显示字段: datetime, unix, timezone, day_of_year
    //   字段别名: datetime:时间, unix:时间戳, timezone:时区, day_of_year:年内天数
    case '/time': {
      const now = new Date();
      const start = new Date(now.getFullYear(), 0, 0);
      const diff = now.getTime() - start.getTime();
      const dayOfYear = Math.floor(diff / 86400000);
      res.end(JSON.stringify({
        datetime: now.toLocaleString('zh-CN'),
        unix: Math.floor(now.getTime() / 1000),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        day_of_year: dayOfYear,
        week: Math.ceil(dayOfYear / 7),
      }));
      break;
    }

    // ===== POST 示例 =====
    // 磁贴配置:
    //   API 地址: http://localhost:3456/echo
    //   请求方法: POST
    //   请求体: {"message": "hello", "count": 42}
    //   显示字段: received_at, your_message, your_count
    //   字段别名: received_at:接收时间, your_message:消息, your_count:数值
    case '/echo': {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        res.end(JSON.stringify({
          received_at: new Date().toLocaleTimeString('zh-CN'),
          your_message: parsed.message ?? '(空)',
          your_count: parsed.count ?? 0,
          body_size: body.length,
        }));
      });
      return;
    }

    // ===== 帮助 =====
    default:
      res.end(JSON.stringify({
        message: '示例 API 服务器',
        endpoints: [
          'GET  /system   - 系统信息',
          'GET  /sensors  - 传感器数据（模拟）',
          'GET  /services - 服务状态（嵌套数据）',
          'GET  /project  - 项目统计',
          'GET  /time     - 当前时间',
          'POST /echo     - 回显请求体',
        ],
        docs: '详见 docs/API磁贴使用指南.md',
      }));
  }
});

server.listen(PORT, () => {
  console.log(`\n  ✦ 示例 API 服务器已启动`);
  console.log(`  ✦ 地址: http://localhost:${PORT}`);
  console.log(`  ✦ 接口: /system /sensors /services /project /time /echo\n`);
});