/**
 * Own identity forms. Baileys 7 sock.user.id can be a LID ("123:63@lid"),
 * not a phone JID — never fabricate `${lidDigits}@s.whatsapp.net`.
 * PN only from a PN-shaped creds.me.id / user.id or lidMapping.
 */
async function resolveSelfForms(sock) {
    const bare = (j) => (j ? String(j).split(':')[0].split('@')[0] : null);
    const domain = (j) => (j && String(j).includes('@') ? String(j).split('@')[1] : null);
    let pn = null, lid = null;
    for (const c of [sock?.authState?.creds?.me?.id, sock?.user?.id, sock?.user?.jid, sock?.authState?.creds?.me?.lid, sock?.user?.lid]) {
        if (!c) continue;
        if (domain(c) === 's.whatsapp.net' && !pn) pn = bare(c) + '@s.whatsapp.net';
        if (domain(c) === 'lid' && !lid) lid = bare(c) + '@lid';
    }
    if (!pn && lid && typeof sock?.signalRepository?.lidMapping?.getPNForLID === 'function') {
        try {
            const mapped = await sock.signalRepository.lidMapping.getPNForLID(lid);
            if (mapped && /^\d+$/.test(bare(mapped) || '')) pn = bare(mapped) + '@s.whatsapp.net';
        } catch (_) {}
    }
    const forms = [pn, lid].filter(Boolean);
    return { pn, lid, forms, numbers: forms.map(bare) };
}

module.exports = {
    command: 'kick',
    aliases: ['remove', 'fire'],
    category: 'admin',
    description: 'Remove user(s) from the group',
    usage: '.kick @user or reply to message',
    groupOnly: true,
    adminOnly: true,

    async handler(sock, message, args, context = {}) {
        const chatId = context.chatId || message.key.remoteJid;
        const isBotAdmin = context.isBotAdmin;

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { 
                text: '❌ *Please make the bot an admin first*' 
            }, { quoted: message });
            return;
        }

        let usersToKick = [];
        const mentionedJids = message.message?.extendedTextMessage?.contextInfo?.mentionedJid;
        
        if (mentionedJids && mentionedJids.length > 0) {
            usersToKick = mentionedJids;
        }
        else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
            usersToKick = [message.message.extendedTextMessage.contextInfo.participant];
        }
        
        if (usersToKick.length === 0) {
            await sock.sendMessage(chatId, { 
                text: '❌ *Please mention a user or reply to their message*\n\nUsage: `.kick @user` or reply with `.kick`'
            }, { quoted: message });
            return;
        }

        const self = await resolveSelfForms(sock);
        const selfForms = new Set(self.forms);
        const norm = (j) => String(j || '').replace(/:\d+@/, '@');

        const metadata = await sock.groupMetadata(chatId);
        const participants = metadata.participants || [];

        const isTryingToKickBot = usersToKick.some(userId => {
            if (selfForms.has(norm(userId))) return true;
            // The bot's participant record may carry the other identity
            // form (id=PN + lid, or id=LID + phoneNumber) than the mention.
            const botParticipant = participants.find(p =>
                [p.id, p.lid, p.phoneNumber].some(f => f && selfForms.has(norm(f))));
            return !!botParticipant &&
                [botParticipant.id, botParticipant.lid, botParticipant.phoneNumber]
                    .some(f => f && norm(f) === norm(userId));
        });

        if (isTryingToKickBot) {
            await sock.sendMessage(chatId, { 
                text: "❌ *I can't kick myself* 🤖"
            }, { quoted: message });
            return;
        }

        try {
            await sock.groupParticipantsUpdate(chatId, usersToKick, "remove");
            
            const usernames = await Promise.all(usersToKick.map(async jid => {
                return `@${jid.split('@')[0]}`;
            }));
            
            await sock.sendMessage(chatId, { 
                text: `🚫 *User${usersToKick.length > 1 ? 's' : ''} Removed*\n\n${usernames.join(', ')} has been kicked from the group!`,
                mentions: usersToKick
            }, { quoted: message });
        } catch (error) {
            console.error('Error in kick command:', error);
            await sock.sendMessage(chatId, { 
                text: '❌ *Failed to kick user(s)*\n\nMake sure the bot has sufficient permissions.'
            }, { quoted: message });
        }
    }
};
