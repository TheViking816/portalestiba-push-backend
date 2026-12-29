// Both public URLs share one Vercel function.
module.exports = (req, res) => {
  switch (req.query.passwordAction) {
    case 'forgot-password':
      return require('../../lib/password/forgot-password')(req, res);
    case 'reset-password':
      return require('../../lib/password/reset-password')(req, res);
    default:
      return res.status(404).end();
  }
};
