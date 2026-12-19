// A file path as a value inside an ffmpeg filter the burn, the subtitle sample, the cover number). ffmpeg reads a
// filter string at two levels: the graph is split on, [ ] first, then each filter's options are split on: (both
// levels use \ to escape and ' to quote). A Windows path breaks both: C:\. holds the option separator and
// backslashes. Backslashes become / (ffmpeg on Windows takes either), then each level's characters are escaped in
// turn, the option level first. A path with none of them (the Mac's) comes back unchanged.
export const ffFilterPath = (p: string): string =>
  p.replace(/\\/g, '/').replace(/[\\':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');
