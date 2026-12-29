import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function notices() {
  const read = name => readFileSync(resolve('node_modules', name), 'utf8').trim()
  const direct = JSON.parse(readFileSync('package.json', 'utf8')).dependencies
  const parts = [readFileSync('../THIRD_PARTY_NOTICES.md', 'utf8').trim()]
  for (const [name, version] of Object.entries(direct)) {
    if (!/^(@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name)) throw Error('Unexpected dependency name')
    const license =
      name === 'qrcode-generator'
        ? read('three/LICENSE').replace(/Copyright [^\n]+/, 'Copyright (c) 2009 Kazuhiko Arase')
        : read(name + '/LICENSE')
    parts.push(name + ' ' + version, license)
    if (name === '@mediapipe/tasks-vision') parts.push(read(name + '/NOTICE'))
  }
  parts.push(
    'usb-serial-for-android 3.12.0 (Android)',
    read('three/LICENSE').replace(
      /Copyright [^\n]+/,
      'Copyright (c) 2011-2013 Google Inc.\nCopyright (c) 2013 Mike Wakerly',
    ),
  )
  return parts.join('\n\n') + '\n'
}
