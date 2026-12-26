// PeerJS comes from the CDN <script> tag; without it single player still works.
export default function Peer(...args) {
  if (window.Peer) return new window.Peer(...args);
  return { on(e, f) { if (e === 'error') setTimeout(() => f({ type: 'network-library-not-loaded' })); }, connect() { return { on() {}, send() {} }; }, destroy() {} };
}
