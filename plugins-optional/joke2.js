const { HTTP_TIMEOUT } = require('../lib/apiUtils');

// icanhazdadjoke (free, no key) with a local fallback list; the previous
// discardapi general-joke backend is down (503). Mirrors PGWIZ-MD joke.js.
const LOCAL_JOKES = [
  "Why don't scientists trust atoms? Because they make up everything!",
  "Why did the scarecrow win an award? Because he was outstanding in his field!",
  "I told my computer I needed a break, and now it won't stop sending me KitKat ads.",
  "Why don't skeletons fight each other? They don't have the guts.",
  "What do you call a fish without eyes? A fsh.",
  "Why did the math book look so sad? Because it had too many problems.",
  "How does a penguin build its house? Igloos it together.",
  "Why did the bicycle fall over? Because it was two-tired.",
];

module.exports = {
  command: 'joke2',
  aliases: ['funny2', 'jokes2'],
  category: 'fun',
  description: 'Get a random general joke',
  usage: '.joke2',

  async handler(sock, message, args, context = {}) {
    const axios = require('axios');
    const chatId = context.chatId || message.key.remoteJid;
    let jokeText;
    try {
      const res = await axios.get('https://icanhazdadjoke.com/', {
        headers: { Accept: 'application/json', 'User-Agent': 'PGWIZ-MD (WhatsApp bot; joke2 command)' },
        timeout: HTTP_TIMEOUT
      });
      if (!res.data?.joke) throw new Error('Empty joke');
      jokeText = `😂 *Joke*\n\n${res.data.joke}`;
    } catch (e) {
      jokeText = `😂 *Joke*\n\n${LOCAL_JOKES[Math.floor(Math.random() * LOCAL_JOKES.length)]}`;
    }
    await sock.sendMessage(chatId, { text: jokeText }, { quoted: message });
  }
};
