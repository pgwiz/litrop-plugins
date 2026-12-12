'use strict';
/**
 * autostatus — auto view + react to WhatsApp status updates.
 * Ported from PGWIZ-MD (main through PR #22) as a self-contained plugin:
 * no ../settings, ../lib/messageConfig or customBaileys dependency.
 *
 * Host wiring: call `handleStatusUpdate(sock, messages)` for incoming
 * status@broadcast messages (messages.upsert payloads work as-is).
 *
 * Reaction delivery: uses sock.reactToStatus(statusKey, emoji) when the
 * host provides it; otherwise relays reactionMessage to status@broadcast
 * with statusJidList = ONLY the author identities (participant as received
 * + participantPn when distinct). Including self or a fabricated
 * PN-from-LID identity breaks delivery silently (PGWIZ-MD, 2026-12-12).
 * All log lines mask JIDs.
 */
const fs = require('fs');
const path = require('path');

let store = null;
try { store = require('../lib/lightweight_store'); } catch (_) { store = null; }

const configPath = path.join(__dirname, '..', 'data', 'autoStatus.json');

function parseEnvBool(val, fallback) {
    if (val === undefined || val === null || String(val).trim() === '') return fallback;
    const s = String(val).trim().toLowerCase();
    if (['true', '1', 'yes', 'on', 'enabled'].includes(s)) return true;
    if (['false', '0', 'no', 'off', 'disabled'].includes(s)) return false;
    return fallback;
}

const DEFAULTS = {
    view: parseEnvBool(process.env.AUTO_STATUS_VIEW ?? process.env.AUTO_READ_STATUS, true),
    react: parseEnvBool(process.env.AUTO_STATUS_REACT ?? process.env.AUTO_REACT_STATUS, true),
    reaction: (process.env.AUTO_STATUS_REACTION || process.env.STATUS_REACTION || '💯').trim() || '💯',
    ignore: []
};

let _cache = null;
let _cacheTime = 0;

async function readConfig() {
    if (_cache && Date.now() - _cacheTime < 5000) return _cache;
    let cfg = { ...DEFAULTS };
    try {
        if (store && typeof store.getSetting === 'function') {
            const stored = await store.getSetting('global', 'autoStatus').catch(() => null);
            if (stored && typeof stored === 'object') cfg = { ...cfg, ...stored };
        } else if (fs.existsSync(configPath)) {
            cfg = { ...cfg, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
        }
    } catch (_) {}
    if (!Array.isArray(cfg.ignore)) cfg.ignore = [];
    _cache = cfg;
    _cacheTime = Date.now();
    return cfg;
}

async function writeConfig(cfg) {
    _cache = cfg;
    _cacheTime = Date.now();
    try {
        if (store && typeof store.saveSetting === 'function') {
            await store.saveSetting('global', 'autoStatus', cfg);
        } else {
            fs.mkdirSync(path.dirname(configPath), { recursive: true });
            fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
        }
    } catch (e) {
        console.error('[AUTOSTATUS] Error writing config:', e.message);
    }
    return cfg;
}

function maskJid(jid) {
    const [user, server] = String(jid || '').split('@');
    const bare = (user || '').split(':')[0];
    return `${bare.slice(0, 3)}***${bare.slice(-2)}@${server || ''}`;
}

const bareUser = (j) => (j ? String(j).split(':')[0].split('@')[0] : null);
const domainOf = (j) => (j && String(j).includes('@') ? String(j).split('@')[1] : null);
const normalizeJid = (j) => (j ? String(j).replace(/:\d+@/, '@') : j);

/**
 * Resolve own PN + LID JIDs. Baileys 7 sock.user.id can be a LID
 * ("123:63@lid"), NOT a phone JID — never derive PN by swapping the domain.
 * Prefer a PN-shaped creds.me.id / user.id, else map LID -> PN via
 * signalRepository.lidMapping.getPNForLID. Unresolved PN stays null.
 */
async function resolveSelfJids(sock) {
    let pn = null, lid = null;
    const candidates = [
        sock?.authState?.creds?.me?.id,
        sock?.user?.id,
        sock?.user?.jid,
        sock?.authState?.creds?.me?.lid,
        sock?.user?.lid
    ];
    for (const c of candidates) {
        if (!c) continue;
        if (domainOf(c) === 's.whatsapp.net' && !pn) pn = bareUser(c) + '@s.whatsapp.net';
        if (domainOf(c) === 'lid' && !lid) lid = bareUser(c) + '@lid';
    }
    if (!pn && lid && typeof sock?.signalRepository?.lidMapping?.getPNForLID === 'function') {
        try {
            const mapped = await sock.signalRepository.lidMapping.getPNForLID(lid);
            if (mapped && /^\d+$/.test(bareUser(mapped) || '')) pn = bareUser(mapped) + '@s.whatsapp.net';
        } catch (_) {}
    }
    return { pn, lid };
}

/** Relay a status reaction with an author-only statusJidList. */
async function relayReactToStatus(sock, statusKey, emoji) {
    const participant = statusKey?.participant;
    if (!participant || participant === 'status@broadcast' || !statusKey?.id) {
        throw new Error('reactToStatus: missing status participant/id');
    }
    const targets = [...new Set([participant, statusKey.participantPn].filter(Boolean).map(normalizeJid))]
        .filter(j => j !== 'status@broadcast');
    // Pre-warm author devices/sessions so SKDM fan-out can encrypt.
    try {
        if (typeof sock.getUSyncDevices === 'function' && typeof sock.assertSessions === 'function') {
            const devices = await sock.getUSyncDevices(targets, true, false).catch(() => []);
            const jids = (devices || []).map(d => d?.jid).filter(Boolean);
            if (jids.length) await sock.assertSessions(jids, false).catch(() => {});
        }
    } catch (_) {}
    const result = await sock.relayMessage('status@broadcast', {
        reactionMessage: {
            key: { remoteJid: 'status@broadcast', id: statusKey.id, participant, fromMe: false },
            text: emoji,
            senderTimestampMs: Date.now()
        }
    }, { statusJidList: targets });
    console.log(`[AUTOSTATUS] reacted ${emoji} to status ${statusKey.id} author=${maskJid(participant)} targets=${targets.map(maskJid).join(',')}`);
    return result;
}

async function reactToStatus(sock, statusKey, emoji) {
    if (typeof sock?.reactToStatus === 'function') {
        const result = await sock.reactToStatus(statusKey, emoji);
        console.log(`[AUTOSTATUS] reacted ${emoji} to status ${statusKey.id} author=${maskJid(statusKey.participant)} via sock.reactToStatus`);
        return result;
    }
    return relayReactToStatus(sock, statusKey, emoji);
}

const NON_CONTENT_KEYS = new Set([
    'senderKeyDistributionMessage', 'messageContextInfo', 'protocolMessage',
    'reactionMessage', 'encReactionMessage', 'pollUpdateMessage', 'keepInChatMessage',
    'pinInChatMessage', 'editedMessage'
]);
const STATUS_MAX_AGE_SEC = 24 * 60 * 60;
const seenStatusKeys = new Set();
const revokedStatusIds = new Set();

function unwrap(msg) {
    let m = msg;
    for (let i = 0; i < 5 && m; i++) {
        const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message ||
            m.documentWithCaptionMessage?.message;
        if (!inner) break;
        m = inner;
    }
    return m;
}

async function handleStatusUpdate(sock, status) {
    try {
        if (!sock) return;
        const cfg = await readConfig();
        if (!cfg.view && !cfg.react) return;

        let msgs = [];
        if (Array.isArray(status)) msgs = status;
        else if (Array.isArray(status?.messages)) msgs = status.messages;
        else if (status?.key && (status.message || status.messageStubType)) msgs = [status];
        if (!msgs.length) return;

        if (seenStatusKeys.size > 2000) seenStatusKeys.clear();
        if (revokedStatusIds.size > 2000) revokedStatusIds.clear();

        const self = await resolveSelfJids(sock);
        const selfForms = new Set([self.pn, self.lid, normalizeJid(sock.user?.id), normalizeJid(sock.user?.lid)].filter(Boolean));

        for (const msg of msgs) {
            const key = msg?.key;
            if (!key || key.remoteJid !== 'status@broadcast' || !key.id) continue;
            const participant = normalizeJid(key.participant || '');
            const dedupeKey = `${participant}:${key.id}`;

            const content = unwrap(msg.message);
            if (content?.protocolMessage) {
                const revokedId = content.protocolMessage.key?.id;
                if (revokedId) revokedStatusIds.add(revokedId);
                continue;
            }
            if (key.fromMe || (participant && selfForms.has(participant))) continue;
            if (revokedStatusIds.has(key.id) || seenStatusKeys.has(dedupeKey)) continue;
            const ts = typeof msg.messageTimestamp === 'object'
                ? Number(msg.messageTimestamp?.low ?? msg.messageTimestamp?.toNumber?.() ?? 0)
                : Number(msg.messageTimestamp || 0);
            if (ts && (Date.now() / 1000 - ts) > STATUS_MAX_AGE_SEC) continue;
            if (!content || typeof content !== 'object') continue; // ciphertext placeholder; decrypted copy re-arrives
            if (Object.keys(content).filter(k => !NON_CONTENT_KEYS.has(k)).length === 0) continue;
            if (cfg.ignore.includes(bareUser(participant))) continue;

            seenStatusKeys.add(dedupeKey);
            if (cfg.view && typeof sock.readMessages === 'function') {
                await sock.readMessages([key]).catch(e =>
                    console.error(`[AUTOSTATUS] view failed author=${maskJid(participant)}:`, e.message));
            }
            if (cfg.react) {
                await reactToStatus(sock, key, cfg.reaction).catch(e =>
                    console.error(`[AUTOSTATUS] react failed author=${maskJid(participant)}:`, e.message));
            }
        }
    } catch (e) {
        console.error('[AUTOSTATUS] Error in handleStatusUpdate:', e.message);
    }
}

module.exports = {
    command: 'autostatus',
    aliases: ['astatus', 'asv', 'autoview', 'statusview'],
    category: 'owner',
    description: 'Auto view and react to status updates (owner only)',
    usage: '.autostatus [on/off] [view on/off] [react on/off] [reaction <emoji>] [ignore <number>]',
    ownerOnly: true,
    handleStatusUpdate,
    reactToStatus,
    readConfig,
    writeConfig,
    resolveSelfJids,
    maskJid,

    async handler(sock, message, args, context = {}) {
        const chatId = context.chatId || message.key.remoteJid;
        const channelInfo = context.channelInfo || {};
        const send = (text) => sock.sendMessage(chatId, { text, ...channelInfo }, { quoted: message });
        try {
            const cfg = await readConfig();
            const sub = (args[0] || '').toLowerCase();
            const val = (args[1] || '').toLowerCase();

            if (!sub) {
                return send(
                    `📱 *AutoStatus Settings*\n\n` +
                    `👁️ *Auto View:* *${cfg.view ? 'ON' : 'OFF'}*\n` +
                    `💫 *Auto React:* *${cfg.react ? 'ON' : 'OFF'}*\n` +
                    `✨ *Reaction:* ${cfg.reaction}\n` +
                    `🚫 *Ignored:* ${cfg.ignore.length}\n\n` +
                    `• \`.autostatus on/off\` - Global toggle\n` +
                    `• \`.autostatus view on/off\`\n` +
                    `• \`.autostatus react on/off\`\n` +
                    `• \`.autostatus reaction <emoji>\`\n` +
                    `• \`.autostatus ignore <number>\` / \`unignore <number>\` / \`ignored\``
                );
            }
            if (sub === 'on' || sub === 'off') {
                cfg.view = cfg.react = sub === 'on';
                await writeConfig(cfg);
                return send(`✅ AutoStatus *${sub.toUpperCase()}* (view + react).`);
            }
            if (sub === 'view' || sub === 'react') {
                if (val !== 'on' && val !== 'off') return send(`Usage: \`.autostatus ${sub} on/off\``);
                cfg[sub] = val === 'on';
                await writeConfig(cfg);
                return send(`✅ Auto ${sub} *${val.toUpperCase()}*.`);
            }
            if (sub === 'reaction') {
                if (!args[1]) return send('Usage: `.autostatus reaction <emoji>`');
                cfg.reaction = args[1];
                await writeConfig(cfg);
                return send(`✅ Reaction set to ${cfg.reaction}.`);
            }
            if (sub === 'ignore' || sub === 'unignore') {
                const num = String(args[1] || '').replace(/\D/g, '');
                if (!num) return send(`Usage: \`.autostatus ${sub} 254712345678\``);
                cfg.ignore = sub === 'ignore'
                    ? [...new Set([...cfg.ignore, num])]
                    : cfg.ignore.filter(n => n !== num);
                await writeConfig(cfg);
                return send(`✅ ${num} ${sub === 'ignore' ? 'ignored' : 'unignored'}.`);
            }
            if (sub === 'ignored') {
                return send(cfg.ignore.length ? `🚫 Ignored:\n${cfg.ignore.join('\n')}` : '🚫 No ignored contacts.');
            }
            return send('Use: `.autostatus on/off` | `view on/off` | `react on/off` | `reaction <emoji>` | `ignore <number>`');
        } catch (err) {
            console.error('[AUTOSTATUS] command error:', err.message);
            return send('❌ Error managing autostatus: ' + err.message);
        }
    }
};
