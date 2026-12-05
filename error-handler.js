window.addEventListener('error', function (e) {
  var m = document.getElementById('message');
  if (!m) return;
  var src = String(e && e.filename || '').split('/').pop();
  m.textContent = 'Errore: ' + (e && e.message || 'imprevisto') + (src ? ' (' + src + ':' + e.lineno + ')' : '');
});
