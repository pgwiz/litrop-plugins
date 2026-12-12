const axios = require('axios');
const { HTTP_TIMEOUT_LONG, unavailable } = require('../lib/apiUtils');

// Uses the owner's own ytsp extractor (env-overridable). The previous
// fallback called a third-party API with a hardcoded key; that key is gone
// and the command now fails fast with a clear message if ytsp is down.
const API_BASE = (process.env.YTSP_API_BASE || 'https://ytsp-api.pgwiz.cloud').replace(/\/+$/, '');

function extractVideoId(url) {
  const match = String(url).match(/(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

module.exports = {
  command: 'ytvid',
  aliases: ['ytvideo', 'ytdl'],
  category: 'download',
  description: 'Download YouTube videos',
  usage: '.ytvid <youtube url> [quality]',

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const url = (args || [])[0];
    const quality = (args || [])[1] || '360';

    if (!url) {
      return await sock.sendMessage(chatId, {
        text: '*YouTube Video Downloader*\n\n*Usage:*\n`.ytvid <url> [quality]`\n\n*Quality Options:* 144, 240, 360 (default), 480, 720, 1080'
      }, { quoted: message });
    }
    const validQualities = ['144', '240', '360', '480', '720', '1080'];
    if (!validQualities.includes(quality)) {
      return await sock.sendMessage(chatId, {
        text: `❌ *Invalid quality!*\n\nSupported qualities: ${validQualities.join(', ')}`
      }, { quoted: message });
    }
    const videoId = extractVideoId(url);
    if (!videoId) {
      return await sock.sendMessage(chatId, { text: '❌ *Invalid YouTube URL!*\n\nPlease provide a valid YouTube link.' }, { quoted: message });
    }

    let title = 'Video';
    let duration = 'N/A';
    let downloadUrl = '';
    try {
      const res = await axios.get(`${API_BASE}/stream/${videoId}`, { timeout: HTTP_TIMEOUT_LONG || 30000 });
      if (res.data) {
        title = res.data.title || title;
        duration = res.data.duration || duration;
        // Prefer the proxy URL: direct googlevideo links are IP-restricted.
        const rawUrl = res.data.proxy_url || res.data.streamUrl || res.data.url;
        if (rawUrl) downloadUrl = rawUrl.startsWith('http') ? rawUrl : `${API_BASE}${rawUrl}`;
      }
    } catch (e) {
      console.error('ytvid extractor error:', e.message);
    }

    if (!downloadUrl) {
      return unavailable(sock, chatId, message, 'ytvid', 'The YouTube extractor did not return a stream link. Try again later.');
    }

    await sock.sendMessage(chatId, {
      video: { url: downloadUrl },
      caption: `🎬 *${title}*\n\n⏱️ *Duration:* ${duration}\n🎥 *Quality:* ${quality}p`,
      mimetype: 'video/mp4',
      fileName: `${title}.mp4`
    }, { quoted: message });
  }
};
