const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');

module.exports = (phase) => {
  const backendOrigin = process.env.BACKEND_ORIGIN?.replace(/\/$/, '');
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    async rewrites() {
      if (!backendOrigin) return [];
      return [{ source: '/api/:path*', destination: `${backendOrigin}/api/:path*` }];
    },
  };
};
