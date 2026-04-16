// 倒计时插件

var Widget = function(props) {
  var settings = props.settings || {};
  var targetDate = settings.targetDate || '2026-01-01T00:00';
  var label = settings.label || '倒计时';
  var showSeconds = settings.showSeconds !== false;
  var style = settings.style || {};
  var accent = style.accentColor || '#00d4ff';

  var nowState = useState(new Date());
  var now = nowState[0];
  var setNow = nowState[1];

  useEffect(function() {
    var timer = setInterval(function() { setNow(new Date()); }, showSeconds ? 1000 : 60000);
    return function() { clearInterval(timer); };
  }, [showSeconds]);

  var target = new Date(targetDate);
  var diff = target.getTime() - now.getTime();
  var isPast = diff < 0;
  var absDiff = Math.abs(diff);

  var days = Math.floor(absDiff / 86400000);
  var hours = Math.floor((absDiff % 86400000) / 3600000);
  var minutes = Math.floor((absDiff % 3600000) / 60000);
  var seconds = Math.floor((absDiff % 60000) / 1000);

  var pad = function(n) { return n < 10 ? '0' + n : '' + n; };

  var timeStr = pad(hours) + ':' + pad(minutes);
  if (showSeconds) timeStr += ':' + pad(seconds);

  return createElement('div', {
    style: { textAlign: 'center', padding: '8px' },
  },
    createElement('div', {
      style: { fontSize: '11px', color: '#4a9ece', marginBottom: '6px', letterSpacing: '1px' },
    }, label),
    createElement('div', {
      style: {
        fontSize: '28px', fontWeight: 700, color: accent,
        fontFamily: "'Microsoft YaHei', monospace",
        textShadow: '0 0 12px ' + accent + '44',
        letterSpacing: '2px',
      },
    }, '' + days),
    createElement('div', {
      style: { fontSize: '10px', color: '#3a7a9e', marginTop: '2px' },
    }, isPast ? '天前' : '天'),
    createElement('div', {
      style: {
        fontSize: '14px', color: isPast ? '#ff6b6b' : '#6aacce',
        fontFamily: "'Microsoft YaHei', monospace",
        marginTop: '4px', fontWeight: 500,
      },
    }, timeStr),
    isPast && createElement('div', {
      style: { fontSize: '9px', color: '#e8a735', marginTop: '4px' },
    }, '已过期')
  );
};

module.exports = { Widget: Widget };