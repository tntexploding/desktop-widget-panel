// Hello World 设置面板
// 设置面板接收 props.settings 和 props.onChange

var SettingsPanel = function(props) {
  var settings = props.settings || {};
  var onChange = props.onChange;

  var update = function(patch) {
    var next = {};
    for (var k in settings) next[k] = settings[k];
    for (var k in patch) next[k] = patch[k];
    onChange(next);
  };

  return createElement('div', { style: { padding: '4px 0' } },
    // 标题
    createElement('div', {
      style: { fontSize: '10px', color: '#4a9ece', fontWeight: 600, marginBottom: '6px' },
    }, '插件设置'),

    // 消息输入
    createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' },
    },
      createElement('span', { style: { fontSize: '10px', color: '#4a9ece', minWidth: '40px' } }, '消息'),
      createElement('input', {
        style: {
          flex: 1, background: 'rgba(0,20,40,0.6)', border: '1px solid rgba(0,150,255,0.2)',
          borderRadius: '3px', color: '#8ec8e8', fontSize: '11px', padding: '3px 6px',
          fontFamily: "'Microsoft YaHei', sans-serif", outline: 'none',
        },
        value: settings.message || '',
        onChange: function(e) { update({ message: e.target.value }); },
        placeholder: 'Hello, World!',
      })
    ),

    // 显示时间开关
    createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: '6px' },
    },
      createElement('span', { style: { fontSize: '10px', color: '#4a9ece', minWidth: '40px' } }, '时间'),
      createElement('input', {
        type: 'checkbox',
        checked: settings.showTime !== false,
        onChange: function(e) { update({ showTime: e.target.checked }); },
        style: { accentColor: '#00d4ff' },
      })
    )
  );
};

module.exports = { SettingsPanel: SettingsPanel };