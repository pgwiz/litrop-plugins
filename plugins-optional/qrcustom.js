// Local QR generation via the `qrcode` package; the previous discardapi
// maker backend is down (503). Mirrors PGWIZ-MD qrcode.js.

function parseColorToHex(input) {
  if (!input) return '#000000';
  const clean = input.trim();
  if (clean.startsWith('#')) return clean;
  const rgbParts = clean.split(/[-,\s]+/).map(n => parseInt(n, 10));
  if (rgbParts.length >= 3 && rgbParts.every(n => !isNaN(n) && n >= 0 && n <= 255)) {
    const toHex = (n) => n.toString(16).padStart(2, '0');
    return `#${toHex(rgbParts[0])}${toHex(rgbParts[1])}${toHex(rgbParts[2])}`;
  }
  return '#000000';
}

module.exports = {
  command: 'customqr',
  aliases: ['makeqr', 'qrgen'],
  category: 'tools',
  description: 'Generate a custom QR code from text with optional size and color',
  usage: '.customqr <text> | <size> | <color>',

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const parts = (args || []).join(' ').split('|').map(s => s.trim());
    const text = parts[0];
    const sizePart = parts[1] || '300';
    const colorPart = parts[2] || '';

    if (!text) {
      return await sock.sendMessage(chatId, {
        text: '🎨 *Custom QR Generator*\n\n📌 Usage:\n.customqr <text> | <size> | <color>\n\n✨ Example:\n.customqr Hello | 400 | 0-0-255'
      }, { quoted: message });
    }

    try {
      const QRCode = require('qrcode');
      const darkColor = parseColorToHex(colorPart);
      const numSize = parseInt(String(sizePart).replace(/[^0-9]/g, ''), 10) || 300;
      const scale = Math.max(4, Math.min(16, Math.floor(numSize / 35)));
      const qrDataUrl = await QRCode.toDataURL(text.slice(0, 2048), {
        errorCorrectionLevel: 'H',
        scale,
        color: { dark: darkColor, light: '#ffffff' }
      });
      const imageBuffer = Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
      await sock.sendMessage(chatId, {
        image: imageBuffer,
        caption: `✅ *QR Code Generated*\n\n📝 Text: ${text}\n📐 Size: ${numSize}x${numSize}\n🎨 Color: ${darkColor}`
      }, { quoted: message });
    } catch (err) {
      console.error('Custom QR Error:', err);
      await sock.sendMessage(chatId, { text: '❌ Failed to generate QR code.' }, { quoted: message });
    }
  }
};
