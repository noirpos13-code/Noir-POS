const { createApp } = require('../lib/http');
const app = createApp();
require('./public')(app);
require('./app')(app);
require('./dev')(app);
module.exports = app;
