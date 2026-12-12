const { HTTP_TIMEOUT } = require('../lib/apiUtils');
const { assertPublicUrl } = require('../lib/freeProviders');

// Free shorteners (TinyURL, then is.gd), mirroring PGWIZ-MD shorten.js.
// The target is validated as a public URL before it is sent anywhere.
module.exports = {
  command: 'tinyurl',
  aliases: ['shorten', 'tiny'],
  category: 'tools',
  description: 'Shorten a URL using TinyURL',
  usage: '.tinyurl <url>',

  async handler(sock, message, args, context = {}) {
    const axios = require('axios');
    const chatId = context.chatId || message.key.remoteJid;
    let query = (args || []).join(' ').trim();

    if (!query) {
      return await sock.sendMessage(chatId, { text: '*Please provide a URL to shorten.*\nExample: .tinyurl https://example.com' }, { quoted: message });
    }
    if (!/^https?:\/\//i.test(query)) query = 'https://' + query;
    try {
      assertPublicUrl(query);
    } catch {
      return await sock.sendMessage(chatId, { text: '❌ Invalid or private URL.' }, { quoted: message });
    }

    let shortUrl = null;
    try {
      const res = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(query)}`, { timeout: HTTP_TIMEOUT });
      if (typeof res.data === 'string' && res.data.trim().startsWith('http')) shortUrl = res.data.trim();
    } catch {}
    if (!shortUrl) {
      try {
        const res = await axios.get(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(query)}`, { timeout: HTTP_TIMEOUT });
        if (typeof res.data === 'string' && res.data.trim().startsWith('http')) shortUrl = res.data.trim();
      } catch {}
    }
    if (!shortUrl) {
      return await sock.sendMessage(chatId, { text: '❌ Failed to shorten URL. The link may be invalid or the shortener is unavailable.' }, { quoted: message });
    }
    await sock.sendMessage(chatId, {
      text: `✨ *YOUR SHORT URL*\n\n🔗 *Original Link:*\n${query}\n\n✂️ *Shortened URL:*\n${shortUrl}`
    }, { quoted: message });
  }
};
