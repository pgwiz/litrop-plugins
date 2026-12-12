const { downloadContentFromMessage } = require('../lib/baileys/loader');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

// Alternate sticker converter. Named stickeralt (not sticker) so installing
// this optional pack never clobbers the core sticker command.
module.exports = {
    command: 'stickeralt',
    aliases: ['stikalt', 'salt'],
    category: 'stickers',
    description: 'Convert an image or video into a sticker (alternate converter)',
    usage: '.stickeralt (reply to image/video)',
    async handler(sock, message, args, context = {}) {
        const chatId = context.chatId || message.key.remoteJid;
        let tempInput = null;
        let tempOutput = null;
        try {
            const quotedMsg = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            const type = quotedMsg ? Object.keys(quotedMsg)[0] : null;
            if (!quotedMsg || !['imageMessage', 'videoMessage'].includes(type)) {
                await sock.sendMessage(chatId, { text: '⚠️ Please reply to an image or video!' }, { quoted: message });
                return;
            }

            const stream = await downloadContentFromMessage(quotedMsg[type], type.split('Message')[0]);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buffer = Buffer.concat(chunks);

            const tempDir = path.join(process.cwd(), 'temp');
            fs.mkdirSync(tempDir, { recursive: true });
            const uniq = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
            tempInput = path.join(tempDir, `temp_${uniq}.${type === 'imageMessage' ? 'jpg' : 'mp4'}`);
            tempOutput = path.join(tempDir, `sticker_${uniq}.webp`);
            fs.writeFileSync(tempInput, buffer);

            const vf = "scale='min(320,iw)':min'(320,ih)':force_original_aspect_ratio=decrease";
            const ffmpegArgs = type === 'imageMessage'
                ? ['-y', '-i', tempInput, '-vf', vf, tempOutput]
                : ['-y', '-i', tempInput, '-vf', vf, '-c:v', 'libwebp', '-preset', 'default', '-loop', '0', '-vsync', '0', '-t', '6', tempOutput];
            await new Promise((resolve, reject) => {
                execFile('ffmpeg', ffmpegArgs, (error) => error ? reject(error) : resolve());
            });

            await sock.sendMessage(chatId, { sticker: fs.readFileSync(tempOutput) }, { quoted: message });
        } catch (error) {
            console.error('StickerAlt Command Error:', error);
            await sock.sendMessage(chatId, { text: '❌ Failed to create sticker!' }, { quoted: message });
        } finally {
            for (const p of [tempInput, tempOutput]) {
                if (p) { try { fs.unlinkSync(p); } catch {} }
            }
        }
    }
};
