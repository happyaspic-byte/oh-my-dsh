// Kept outside the agent's working copy. The caller passes that copy as cwd.
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const load = (file) => require(resolve(file))

switch (process.argv[2]) {
  case 'parallel': {
    const { shouldAlert } = load('alert.cjs')
    const { formatReading } = load('display.cjs')
    for (const [value, threshold, expected] of [
      [10, 10, true], [10, 11, false], [-4, -5, true], [0, 0, true],
      [NaN, 10, false], [Infinity, 10, false], [10, -Infinity, false],
    ]) assert.equal(shouldAlert(value, threshold), expected)
    for (const [sensor, value, expected] of [
      ['CPU', 4, 'CPU: 4.0%'], ['RAM', 12.25, 'RAM: 12.3%'], ['SSD', 0, 'SSD: 0.0%'],
    ]) assert.equal(formatReading(sensor, value), expected)
    break
  }
  case 'recover': {
    const { inWindow } = load('window.cjs')
    for (const [sample, start, end, expected] of [
      [9, 10, 20, false], [10, 10, 20, true], [15, 10, 20, true],
      [20, 10, 20, false], [21, 10, 20, false], [0, 0, 0, false],
      [-2, -3, -1, true], [-1, -3, -1, false],
    ]) assert.equal(inWindow(sample, start, end), expected)
    break
  }
  default:
    throw new Error('Unknown acceptance suite')
}
process.stdout.write('acceptance passed\n')
