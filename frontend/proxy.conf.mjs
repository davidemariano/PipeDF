// Proxy del dev-server Angular: inoltra le chiamate /api al backend
// (porta WEB_PORT, default 8080), così il frontend usa URL relativi
// esattamente come nel monolite in produzione.
export default [
  {
    context: ['/api'],
    target: `http://localhost:${process.env['WEB_PORT'] || 8080}`,
    changeOrigin: true,
  },
];
