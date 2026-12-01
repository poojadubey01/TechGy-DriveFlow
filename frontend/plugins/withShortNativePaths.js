const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

/**
 * Windows only: keeps native (C++) build paths under Windows' 260-character limit.
 *
 * Code that compiles C++ (Skia, Worklets, the app's generated native glue…) puts each object file
 * under a folder named after the source file's full path, so the project's path appears twice.
 * With the project in a long folder (e.g. C:\Users\<name with a space>\Desktop\DriveFlow-App) the
 * build stops with "ninja: error: mkdir(...): No such file or directory" or "Filename longer than
 * 260 characters". Two settings fix it:
 *
 * 1. CMAKE_OBJECT_PATH_MAX: CMake shortens object names itself once a path passes this limit, but
 *    Expo sets it to 1024 for every module. Expo's own property lowers it to 240: above the
 *    ~180-character object folders of the libraries (CMake can't shorten a path whose folder alone
 *    passes the limit) and under Windows' 248/260 limits for folders/files.
 * 2. The app module's own native build folder (android/app/.cxx) nests the autolinked libraries'
 *    generated code another level deeper, so even shortened names don't fit there. Its CMake build
 *    folder moves to a short path on the system drive (C:\dfcxx\app).
 *
 * Applied when the Android project is generated on Windows; builds elsewhere (EAS, macOS) keep
 * Expo's defaults.
 */
const KEY = 'expo.android.cmakeObjectPathMax';
const VALUE = '240';
const MARKER = '// @driveflow short-native-paths';
const APP_BLOCK = `
${MARKER}
// Windows: build the app's native code in a short folder (see plugins/withShortNativePaths.js).
if (System.getProperty('os.name').toLowerCase().contains('windows')) {
  android.externalNativeBuild.cmake.buildStagingDirectory = file("\${System.getenv('SystemDrive') ?: 'C:'}/dfcxx/app")
}
`;

module.exports = function withShortNativePaths(config) {
  if (process.platform !== 'win32') return config;
  config = withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const existing = props.find((p) => p.type === 'property' && p.key === KEY);
    if (existing) existing.value = VALUE;
    else props.push({ type: 'property', key: KEY, value: VALUE });
    return cfg;
  });
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language === 'groovy' && !cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents += APP_BLOCK;
    }
    return cfg;
  });
};
