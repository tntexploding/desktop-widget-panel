// 倒计时设置面板

var SettingsPanel = function(props) {
  var settings = props.settings || {};
  var onChange = props.onChange;

  var update = function(patch) {
    var next = {};
    for (var k in settings) next[k] = settings[k];
    for (var k in patch) next[k] = patch[k];
    onChange(next);
  };

  var row = function(label, child) {
    return createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' },
    },
      createElement('span', { style: { fontSize: '10px', color: '#4a9ece', minWidth: '48px' } }, label),
      child
    );
  };

  var inputStyle = {
    flex: 1, background: 'rgba(0,20,40,0.6)', border: '1px solid rgba(0,150,255,0.2)',
    borderRadius: '3px', color: '#8ec8e8', fontSize: '11px', padding: '3px 6px',
    fontFamily: "'Microsoft YaHei', sans-serif", outline: 'none',
  };

  return createElement('div', { style: { padding: '4px 0' } },
    createElement('div', {
      style: { fontSize: '10px', color: '#4a9ece', fontWeight: 600, marginBottom: '6px' },
    }, '倒计时设置'),

    row('标签', createElement('input', {
      style: inputStyle,
      value: settings.label || '',
      onChange: function(e) { update({ label: e.target.value }); },
      placeholder: '倒计时',
    })),

    row('目标时间', createElement('input', {
      type: 'datetime-local',
      style: inputStyle,
      value: settings.targetDate || '',
      onChange: function(e) { update({ targetDate: e.target.value }); },
    })),

    row('显示秒', createElement('input', {
      type: 'checkbox',
      checked: settings.showSeconds !== false,
      onChange: function(e) { update({ showSeconds: e.target.checked }); },
      style: { accentColor: '#00d4ff' },
    }))
  );
};

module.exports = { SettingsPanel: SettingsPanel };