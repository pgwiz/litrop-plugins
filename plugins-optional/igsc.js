const { igdl } = require('ruhend-scraper');
const axios = require('axios');
const { stickercropFromBuffer } = require('./stickercrop');
const { assertPublicUrl } = require('../lib/freeProviders');
const { HTTP_TIMEOUT_LONG } = require('../lib/apiUtils');

// Convert an Instagram post/reel to cropped stickers. Media URLs returned
// by the scraper are validated as public and size-capped before download;
// the old unbounded fetch (maxContentLength: Infinity) is gone, as is the
// dead duplicate ffmpeg converter that used to live in this file.
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

async function fetchBufferFromUrl(url) {
  assertPublicUrl(url);
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
    timeout: HTTP_TIMEOUT_LONG || 30000,
    maxContentLength: MAX_MEDIA_BYTES,
    maxBodyLength: MAX_MEDIA_BYTES
  });
  return Buffer.from(res.data);
}

module.exports = {
  command: 'igsc',
  aliases: ['igstickercrop', 'instacrop'],
  category: 'stickers',
  description: 'Convert Instagram post/reel to cropped sticker',
  usage: '.igsc <instagram URL>',

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const channelInfo = context.channelInfo || {};

    try {
      const text = (args || []).join(' ') ||
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || '';
      const urlMatch = text.match(/https?:\/\/\S+/);

      let igUrl = null;
      if (urlMatch) {
        try {
          const u = assertPublicUrl(urlMatch[0]);
          if (/(^|\.)instagram\.com$/i.test(u.hostname)) igUrl = u.toString();
        } catch {}
      }
      if (!igUrl) {
        await sock.sendMessage(chatId, {
          text: 'Send an Instagram post/reel link.\nUsage: .igsc <url>',
          ...channelInfo
        }, { quoted: message });
        return;
      }

      await sock.sendMessage(chatId, { react: { text: '🔄', key: message.key } });

      const downloadData = await igdl(igUrl).catch(() => null);
      const rawItems = (downloadData?.data || []).filter(m => m && m.url);
      const seenUrls = new Set();
      const items = [];
      for (const m of rawItems) {
        if (!seenUrls.has(m.url)) {
          seenUrls.add(m.url);
          items.push(m);
        }
      }
      if (items.length === 0) {
        await sock.sendMessage(chatId, {
          text: '❌ No media found at the provided link.',
          ...channelInfo
        }, { quoted: message });
        return;
      }

      const maxItems = Math.min(items.length, 10);
      const seenHashes = new Set();
      let sent = 0;
      for (let i = 0; i < maxItems; i++) {
        try {
          const media = items[i];
          const isVideo = (media?.type === 'video') || /\.(mp4|mov|avi|mkv|webm)(\?|$)/i.test(media.url);
          const buffer = await fetchBufferFromUrl(media.url);
          const hash = require('crypto').createHash('sha1').update(buffer).digest('hex');
          if (seenHashes.has(hash)) continue;
          seenHashes.add(hash);

          const stickerBuffer = await stickercropFromBuffer(buffer, isVideo);
          await sock.sendMessage(chatId, { sticker: stickerBuffer, ...channelInfo }, { quoted: message });
          sent++;
          if (i < maxItems - 1) await new Promise(r => setTimeout(r, 800));
        } catch (perItemErr) {
          console.error('IGSC item error:', perItemErr.message);
        }
      }
      if (sent === 0) {
        await sock.sendMessage(chatId, {
          text: '❌ Failed to create cropped sticker from Instagram link.',
          ...channelInfo
        }, { quoted: message });
      }
    } catch (err) {
      console.error('Error in igsc command:', err.message);
      await sock.sendMessage(chatId, {
        text: 'Failed to create cropped sticker from Instagram link.',
        ...channelInfo
      }, { quoted: message });
    }
  }
};
