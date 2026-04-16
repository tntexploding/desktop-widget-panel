// Hello World 插件
// 插件通过 module.exports 导出组件
// 可用全局变量: React, useState, useEffect, useCallback, useMemo, useRef, createElement, Fragment

var Widget = function(props) {
  var settings = props.settings || {};
  var message = settings.message || 'Hello, World!';
  var showTime = settings.showTime !== false;
  var style = settings.style || {};
  var accent = style.accentColor || '#00d4ff';

  var timeState = useState(new Date());
  var time = timeState[0];
  var setTime = timeState[1];

  useEffect(function() {
    if (!showTime) return;
    var timer = setInterval(function() { setTime(new Date()); }, 1000);
    return function() { clearInterval(timer); };
  }, [showTime]);

  return createElement('div', {
    style: { textAlign: 'center', padding: '8px' },
  },
    createElement('div', {
      style: {
        fontSize: '16px',
        fontWeight: 700,
        color: accent,
        marginBottom: '8px',
        textShadow: '0 0 10px ' + accent + '44',
      },
    }, message),
    showTime && createElement('div', {
      style: {
        fontSize: '12px',
        color: '#4a9ece',
        fontFamily: "'Microsoft YaHei', monospace",
      },
    }, time.toLocaleTimeString('zh-CN'))
  );
};

module.exports = { Widget: Widget };