// YouTube's embedded player, driven from here with postMessage.
// The player is a frame from youtube.com, which the browser keeps apart from Verti's page. YouTube's own script for
// it (the "IFrame API", www.youtube.com/iframe_api) would run inside Verti's page instead, with everything the page
// may do: save settings, set the clipboard, send any message to the host. So Verti doesn't load it, and speaks the
// frame's message protocol itself (the one that script speaks; read from it on 2026-12-22):
//   - Every message is JSON text. Ours carry { id, channel: 'widget' }; the frame's carry the same id.
//   - We send { event: 'listening' } every 250 ms until the frame answers with `initialDelivery`.
//   - Calls are { event: 'command', func, args }; `addEventListener` asks for an event by name.
//   - The frame sends `infoDelivery` with what changed (state, time, song, playlist), kept here in `info`, and the
//     events asked for as { event: <name>, info: <its data> }.
// Only the method names of YouTube's script that the music card uses are here.

const YOUTUBE = 'https://www.youtube.com';
let frames = 0;

/** The player's states, as YouTube numbers them. */
export const State = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

export class YoutubeFrame {
  /**
   * Puts the player's frame in `holder`'s place. `vars` are YouTube's player parameters; `events` are called with the
   * event's data: onReady(), onStateChange(state), onError(code).
   */
  constructor(holder, { width, height, vars = {}, events = {} }) {
    this.id = ++frames;
    this.events = events;
    this.info = {};
    this.heard = false; // the frame has sent something: it takes commands now
    this.queue = [];
    const query = new URLSearchParams({ ...vars, enablejsapi: 1, origin: location.origin, widgetid: this.id });
    this.frame = Object.assign(document.createElement('iframe'), {
      width, height, title: 'YouTube', referrerPolicy: 'strict-origin-when-cross-origin',
      allow: 'autoplay; encrypted-media; picture-in-picture',
      src: `${YOUTUBE}/embed/?${query}`,
    });
    this.onMessage = (e) => this.receive(e);
    addEventListener('message', this.onMessage);
    this.frame.id = holder.id;
    holder.replaceWith(this.frame);
    for (const name of ['onReady', 'onStateChange', 'onError']) this.call('addEventListener', name);
    this.knock();
    this.frame.addEventListener('load', () => this.knock());
  }

  /** Takes the player away. */
  destroy() {
    clearInterval(this.knocking);
    removeEventListener('message', this.onMessage);
    this.frame.remove();
  }

  /** Tells the frame we are listening until it answers: it may not be loaded yet, and says nothing by itself. */
  knock() {
    clearInterval(this.knocking);
    this.knocking = setInterval(() => this.post({ event: 'listening' }), 250);
  }

  post(message) {
    this.frame.contentWindow?.postMessage(JSON.stringify({ ...message, id: this.id, channel: 'widget' }), YOUTUBE);
  }

  call(func, ...args) {
    const message = { event: 'command', func, args };
    if (this.heard) this.post(message); else this.queue.push(message);
  }

  receive(e) {
    // Only this player's own frame, at YouTube's address, is heard; what it sends is data, never code.
    if (e.origin !== YOUTUBE || e.source !== this.frame.contentWindow || typeof e.data !== 'string') return;
    let message;
    try { message = JSON.parse(e.data); } catch { return; }
    if (message?.id !== this.id) return;
    if (!this.heard) {
      this.heard = true;
      for (const waiting of this.queue.splice(0)) this.post(waiting);
    }
    const { event, info } = message;
    const isObject = info !== null && typeof info === 'object';
    if (event === 'initialDelivery') {
      clearInterval(this.knocking);
      this.info = isObject ? { ...info } : {};
    } else if (event === 'infoDelivery') {
      if (isObject) Object.assign(this.info, info);
    } else if (event === 'alreadyInitialized') clearInterval(this.knocking);
    else if (event === 'readyToListen') this.post({ event: 'listening' });
    else if (typeof event === 'string' && Object.hasOwn(this.events, event)) this.events[event](info);
  }

  // What the frame last told us.
  getPlayerState() { return this.info.playerState; }
  getPlaylist() { return Array.isArray(this.info.playlist) ? this.info.playlist : null; }
  getPlaylistIndex() { return Number.isInteger(this.info.playlistIndex) ? this.info.playlistIndex : -1; }
  getDuration() { return Number(this.info.duration) || 0; }
  /** { title, author } of the song, as texts. */
  getVideoData() {
    const data = this.info.videoData ?? {};
    return { title: typeof data.title === 'string' ? data.title : '', author: typeof data.author === 'string' ? data.author : '' };
  }
  /** The frame reports the time now and then; while playing it is moved on from the report (by a second at most). */
  getCurrentTime() {
    let time = Number(this.info.currentTime) || 0;
    if (this.info.playerState === State.PLAYING) {
      const since = (Date.now() / 1000 - this.info.currentTimeLastUpdated_) * (this.info.playbackRate || 1);
      if (since > 0) time += Math.min(since, 1);
    }
    return time;
  }

  // Calls. A new playlist makes what we know about the old one stale.
  loadPlaylist(ids) { this.info = {}; this.call('loadPlaylist', ids); }
  cuePlaylist(ids) { this.info = {}; this.call('cuePlaylist', ids); }
  playVideo() { this.call('playVideo'); }
  pauseVideo() { this.call('pauseVideo'); }
  nextVideo() { this.call('nextVideo'); }
  previousVideo() { this.call('previousVideo'); }
  playVideoAt(index) { this.call('playVideoAt', index); }
  seekTo(seconds, allowSeekAhead) { this.call('seekTo', seconds, allowSeekAhead); }
  setVolume(level) { this.call('setVolume', level); }
  unMute() { this.call('unMute'); }
  setShuffle(on) { this.call('setShuffle', on); }
  setLoop(on) { this.call('setLoop', on); }
}
