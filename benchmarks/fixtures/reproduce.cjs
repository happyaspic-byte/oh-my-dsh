const assert = require('node:assert/strict')
const { inWindow } = require('./window.cjs')

assert.equal(inWindow(10, 10, 20), true)
assert.equal(inWindow(20, 10, 20), false, 'the end of the window is exclusive')
