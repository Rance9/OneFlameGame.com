// The releases people may download. make-release.mjs prints each entry from the exact approved game file. An entry names
// one ZIP by its SHA-256, so the service can hand over that file and no other. The service gives out a release only
// while its entry is here and says open: true. With no entries, the service is closed.
export const RELEASES = {};
