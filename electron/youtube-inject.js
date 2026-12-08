// Runs inside the YouTube window (injected by main.cjs after every load and in-page navigation).
// It sends whatever video is playing there to Song Space over a local WebRTC link:
//   picture  the <video> element drawn onto a canvas 30 times a second (one steady track, whatever
//            YouTube does with its player between videos and adverts)
//   sound    the element's own audio track, so Song Space hears this video and nothing else
// Nothing on the page is changed, and playback is not rerouted: you still hear it normally.
(() => {
  if (window.__songSpace) return;
  const bridge = window.songSpaceBridge;
  if (!bridge) return;
  window.__songSpace = true;

  const W = 1280, H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const picture = canvas.captureStream(30).getVideoTracks()[0];

  let pc = null, audioSender = null;
  let owner = null, tapped = null, audio = null, frames = 0;

  const playing = () => {
    const all = [...document.querySelectorAll('video')].filter((v) => v.videoWidth > 0 && v.readyState >= 2);
    return all.find((v) => !v.paused) || all[0] || null;
  };

  function tapAudio(v) {
    // When the element starts playing something else (an advert ending, the next video), its captured stream
    // gains a new audio track, but the old one stays "live" and goes silent. So always follow the newest live
    // track, and stop the old one.
    try {
      if (owner !== v || !tapped) { tapped = v.captureStream(); owner = v; }
      const live = tapped.getAudioTracks().filter((t) => t.readyState === 'live').pop();
      if (live && live !== audio) {
        const old = audio;
        audio = live;
        if (audioSender) audioSender.replaceTrack(audio).catch(() => {});
        if (old) { try { old.stop(); tapped.removeTrack(old); } catch (_) {} }
      }
    } catch (_) { /* protected video: no sound can be taken from it */ }
  }

  setInterval(() => {
    const v = playing();
    g.fillStyle = '#000';
    if (!v) { g.fillRect(0, 0, W, H); return; }
    const s = Math.min(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * s, h = v.videoHeight * s;
    if (w < W || h < H) g.fillRect(0, 0, W, H);
    try { g.drawImage(v, (W - w) / 2, (H - h) / 2, w, h); frames++; } catch (_) {}
    tapAudio(v);
  }, 33);

  // Ask for full-band stereo: the default is tuned for speech.
  const music = (sdp) => sdp.replace(/a=fmtp:(\d+) ([^\r\n]*useinbandfec=1[^\r\n]*)/g, (line) => (/stereo=1/.test(line) ? line : `${line};stereo=1;maxaveragebitrate=256000`));

  async function connect() {
    if (pc) { try { pc.close(); } catch (_) {} }
    pc = new RTCPeerConnection();
    const pictureSender = pc.addTrack(picture, new MediaStream([picture]));
    // Both ends are on this machine: keep the full picture instead of shrinking it to save bandwidth.
    try {
      const p = pictureSender.getParameters();
      p.degradationPreference = 'maintain-resolution';
      if (p.encodings && p.encodings[0]) p.encodings[0].maxBitrate = 12000000;
      pictureSender.setParameters(p).catch(() => {});
    } catch (_) {}
    audioSender = pc.addTransceiver('audio', { direction: 'sendonly' }).sender;
    if (audio && audio.readyState === 'live') audioSender.replaceTrack(audio).catch(() => {});
    pc.onicecandidate = (e) => { if (e.candidate) bridge.signal({ type: 'ice', candidate: e.candidate.toJSON() }); };
    const offer = await pc.createOffer();
    offer.sdp = music(offer.sdp);
    await pc.setLocalDescription(offer);
    bridge.signal({ type: 'offer', sdp: offer.sdp });
  }

  bridge.onSignal(async (m) => {
    try {
      if (m.type === 'ready') await connect();
      else if (m.type === 'answer' && pc) await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      else if (m.type === 'ice' && pc && m.candidate) await pc.addIceCandidate(m.candidate);
    } catch (e) { console.warn('song space link', e); }
  });

  window.__songSpaceState = () => ({
    video: !!playing(), frames, audio: audio ? audio.readyState : 'none', link: pc ? pc.connectionState : 'none',
  });

  bridge.signal({ type: 'hello' });
})();
