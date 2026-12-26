// tests/host/FileNames.test.js
import { describe, it, expect } from 'vitest'
import { FILE_PATTERN, WILDCARDS, dateName, fileNames } from '../../src/host/FileNames.js'

const file = (more = {}) => ({ project: 'My song', region: 'Verse', regionnumber: '1', track: 'Mix', tracknumber: '', date: '2026-12-26', ...more })

describe('fileNames', () => {
  it('puts a value in place of every wildcard, the longer name before the shorter one it begins with', () => {
    expect(fileNames('$project_$region-$regionnumber-$track-$date', [file()], 'wav')).toEqual(['My-song_Verse-1-Mix-2026-12-26.wav'])
    const every = Object.keys(WILDCARDS).join('+')
    expect(fileNames(every, [file({ tracknumber: '4' })], 'wav')[0]).not.toContain('$')
  })

  it('counts the files with enough digits to sort', () => {
    expect(fileNames(FILE_PATTERN, [file(), file()], 'wav')).toEqual(['01-Verse-Mix.wav', '02-Verse-Mix.wav'])
    expect(fileNames('$filenumber', Array.from({ length: 100 }, () => file()), 'wav').at(0)).toBe('001.wav')
  })

  it('makes a folder of a slash in the pattern and not of one in a value, and never leaves the zip', () => {
    expect(fileNames('$track/$region', [file({ region: 'A/B \\ C' })], 'wav')).toEqual(['Mix/A-B-C.wav'])
    expect(fileNames('$region/x', [file({ region: '../up' })], 'wav')).toEqual(['up/x.wav'])
    expect(() => fileNames('../$region', [file()], 'wav')).toThrow(/without a name/)
    expect(() => fileNames('/$region', [file()], 'wav')).toThrow(/without a name/)
  })

  it('keeps the letters of any alphabet', () => {
    expect(fileNames('$region', [file({ region: 'Año 日本' })], 'wav')).toEqual(['Año-日本.wav'])
  })

  it('refuses a wildcard it does not know, a name with nothing in it, and one name for two files whatever the case', () => {
    expect(() => fileNames('$reigon', [file()], 'wav')).toThrow(/no such wildcard: \$reigon/)
    expect(() => fileNames('$', [file()], 'wav')).toThrow(/no such wildcard/)
    expect(() => fileNames('$region', [file({ region: '???' })], 'wav')).toThrow(/file 1 without a name/)
    expect(() => fileNames('$region', [file(), file({ region: 'VERSE' })], 'wav')).toThrow(/Two files would be called VERSE.wav/)
  })

  it('writes the date where the person is', () => {
    expect(dateName(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})
