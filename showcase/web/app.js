(() => {
  'use strict';
  const apiBase = (window.SIVA_API_URL || '').replace(/\/$/, '');
  const messages = document.querySelector('#messages');
  const form = document.querySelector('#chat-form');
  const prompt = document.querySelector('#prompt');
  const send = document.querySelector('#send');
  const status = document.querySelector('#status');
  const history = [];
  const addMessage = (role, text) => {
    const article = document.createElement('article'); article.className = `message ${role}`;
    const who = document.createElement('span'); who.className = 'speaker'; who.textContent = role === 'user' ? 'YOU' : 'SIVA';
    const body = document.createElement('p'); body.textContent = text;
    article.append(who, body); messages.append(article); messages.scrollTop = messages.scrollHeight; return body;
  };
  const fit = () => { prompt.style.height = 'auto'; prompt.style.height = `${Math.min(prompt.scrollHeight, 140)}px`; };
  prompt.addEventListener('input', fit);
  document.querySelectorAll('.suggestions button').forEach((button) => button.addEventListener('click', () => { prompt.value = button.textContent; fit(); prompt.focus(); }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); const text = prompt.value.trim(); if (!text || send.disabled) return;
    status.textContent = ''; addMessage('user', text); prompt.value = ''; fit(); send.disabled = true;
    const response = addMessage('assistant', 'Thinking…');
    try {
      if (!apiBase) throw new Error('The SIVA web service is not connected yet. Set SIVA_API_URL to your deployed Render API URL.');
      const exchange = [...history, { role: 'user', text }].slice(-12);
      const res = await fetch(`${apiBase}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: exchange }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `SIVA could not reply (${res.status}).`);
      response.textContent = data.reply;
      history.push({ role: 'user', text }, { role: 'model', text: data.reply });
      if (history.length > 12) history.splice(0, history.length - 12);
    } catch (error) { response.textContent = 'I couldn’t reach the service just now.'; status.textContent = error.message; }
    finally { send.disabled = false; prompt.focus(); messages.scrollTop = messages.scrollHeight; }
  });
  if (window.Siva?.types) {
    window.SIVA_ONLY = ['sidekick'];
    const canvas = document.querySelector('#stage');
    window.Siva.bootDesktop(canvas);
    const point = (event) => window.Siva.ptr(event.clientX, event.clientY, performance.now());
    window.addEventListener('pointermove', point, { passive: true });
    window.addEventListener('pointerdown', point, { passive: true });
  }
})();
