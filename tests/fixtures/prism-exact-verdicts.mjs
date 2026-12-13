// Sanitized five-take Harness.judge/write_verdict output from isolated CPU HTTP fixtures.
// These are contract examples, not evidence of GPU parity or artist approval.
export const verdicts = {
  "t2v": {
    "audio": "reproducible across runs of one recipe (twin 6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a == repeat 6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a), and the break-test's differs (fa7c4d35747b67e41cc6fa6a118ee156acb8ab2a35746c1873f12c17d5632b5b); both tapped takes must match the twin's",
    "certifies": [
      "ltx25-lab-prism-t2v-two-stage"
    ],
    "checks": {
      "armRecorded": true,
      "audioArmIsTwin": true,
      "audioBreakTestDiffers": true,
      "audioObserveIsTwin": true,
      "audioReproducible": true,
      "bothStagesRecorded": true,
      "breakTestBatched": true,
      "breakTestDiffers": true,
      "comfyuiSourcesMatch": true,
      "configurationMatch": true,
      "decoderMatch": true,
      "memoryPolicyMatch": true,
      "observeArmsOff": true,
      "packConsistent": true,
      "packIsCheckout": true,
      "packVerified": true,
      "repeatReproducesTwin": true,
      "seedsMatch": true,
      "tapsVerified": true,
      "videoArmIsTwin": true,
      "videoObserveIsTwin": true,
      "videoReproducible": true
    },
    "cockpit": "http://fixture.invalid",
    "finishedAt": "2026-09-30T00:10:00Z",
    "gated": {
      "breakTest": "ltx25-lab-prism-t2v-two-stage-breaktest",
      "clipAudioFromSampler": true,
      "cockpitTaps": {
        "comfyuiSourcesMatch": {
          "arm": true,
          "breaktest": true,
          "observe": true
        },
        "comfyuiSourcesMismatched": {},
        "expected": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
        "loaded": {
          "arm": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "breaktest": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "observe": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8"
        }
      },
      "expectedRevisions": {
        "arm": "ltx25-lab-prism-t2v-two-stage@sha256:b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb",
        "breaktest": "ltx25-lab-prism-t2v-two-stage-breaktest@sha256:76bb33a89ef34b4f8a0ba69bea74654a98e43ee44ab5e3e8c015e8520c831e99",
        "observe": "ltx25-lab-prism-t2v-two-stage@sha256:b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb",
        "repeat": "ltx25-lab-t2v-two-stage@sha256:c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede",
        "twin": "ltx25-lab-t2v-two-stage@sha256:c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede"
      },
      "lane": "t2v",
      "prism": "ltx25-lab-prism-t2v-two-stage",
      "twin": "ltx25-lab-t2v-two-stage"
    },
    "note": "For t2v-adapter this PASS concerns only the exact composed manifest and non-observer bindings in runs.*.configuration; it does not authorize a package-wide or other-adapter certification. Seeds, digests and taps are read from each Run's receipt. A PASS certifies the one prism package named in `certifies`, at the cockpit-taps hash and template revisions in `gated`, for the streams in `scope` only, and no other lane, package, pack or stream: scope \"video\" says nothing about audio, and `audio` says why no audio claim was made (the lane's clip carries its input song, no take had an audio stream, the untapped twin's own Reproduce did not decode to its audio, or the break-test's audio did not differ from the twin's). It is one seed on one picture: a second seed is a second gate (AGENTS.md \u00a78au).",
    "reason": "every check held",
    "request": {
      "adapterSha256": null,
      "adapterStrength": null,
      "arm": "deaf",
      "audioStartSeconds": null,
      "geometry": [
        1920,
        1088,
        5.0,
        24
      ],
      "imageSha256": null,
      "lane": "t2v",
      "seed": 424242,
      "songSha256": null
    },
    "runs": {
      "arm": {
        "arms": {
          "prismArmDeaf": 1,
          "prismArmMute": 0,
          "prismArmNegative": 0,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "c7f9d2082a8d9177880fe91f6e0f3e4ec307714f3c314198055eabd31e438720",
          "slots": {
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage@sha256:b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage",
        "pixelFormat": "yuv420p",
        "runId": "8dbd55d3-dd2f-40d5-88eb-cfe8cb19067d",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [
            "deaf"
          ],
          "breakTestBatches": [],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 38,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "breaktest": {
        "arms": {
          "prismArmDeaf": 0,
          "prismArmMute": 0,
          "prismArmNegative": 1,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "fa7c4d35747b67e41cc6fa6a118ee156acb8ab2a35746c1873f12c17d5632b5b",
        "configuration": {
          "manifestSha256": "c7f9d2082a8d9177880fe91f6e0f3e4ec307714f3c314198055eabd31e438720",
          "slots": {
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage-breaktest@sha256:76bb33a89ef34b4f8a0ba69bea74654a98e43ee44ab5e3e8c015e8520c831e99",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage-breaktest",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage-breaktest",
        "pixelFormat": "yuv420p",
        "runId": "e4b31dbf-e5d0-488f-bba3-2a64484c489d",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [
            "negative"
          ],
          "breakTestBatches": [
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ]
          ],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 38,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ef898a89953ce515a862696f8b4b0a538e06e4d2ad3b94fe987db765db4e413c"
      },
      "observe": {
        "arms": {
          "prismArmDeaf": 0,
          "prismArmMute": 0,
          "prismArmNegative": 0,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "c7f9d2082a8d9177880fe91f6e0f3e4ec307714f3c314198055eabd31e438720",
          "slots": {
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage@sha256:b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage",
        "pixelFormat": "yuv420p",
        "runId": "73096214-adb8-47c5-9767-2d1815451851",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [],
          "breakTestBatches": [],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 26,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "repeat": {
        "arms": {},
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "c7f9d2082a8d9177880fe91f6e0f3e4ec307714f3c314198055eabd31e438720",
          "slots": {
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-t2v-two-stage@sha256:c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-t2v-two-stage",
          "parentRunId": "87045b5e-4ee1-49c3-884a-1cc541772c9e",
          "relation": "retry-of"
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-t2v-two-stage",
        "pixelFormat": "yuv420p",
        "runId": "6dac561a-1873-41e0-a3d8-6b509df51d0e",
        "seeds": [
          424242,
          42
        ],
        "taps": null,
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "twin": {
        "arms": {},
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "c7f9d2082a8d9177880fe91f6e0f3e4ec307714f3c314198055eabd31e438720",
          "slots": {
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-t2v-two-stage@sha256:c2fbf89b7700a5545655fc8afff5416c0f51aac654fd0bdd6739299528e8aede",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-t2v-two-stage",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-t2v-two-stage",
        "pixelFormat": "yuv420p",
        "runId": "87045b5e-4ee1-49c3-884a-1cc541772c9e",
        "seeds": [
          424242,
          42
        ],
        "taps": null,
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      }
    },
    "schema": "prism-parity/v3",
    "scope": "video+audio",
    "startedAt": "2026-09-30T00:00:00Z",
    "verdict": "PASS"
  },
  "t2v-adapter": {
    "audio": "reproducible across runs of one recipe (twin 6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a == repeat 6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a), and the break-test's differs (fa7c4d35747b67e41cc6fa6a118ee156acb8ab2a35746c1873f12c17d5632b5b); both tapped takes must match the twin's",
    "certifies": [
      "ltx25-lab-prism-t2v-two-stage-adapter"
    ],
    "checks": {
      "armRecorded": true,
      "audioArmIsTwin": true,
      "audioBreakTestDiffers": true,
      "audioObserveIsTwin": true,
      "audioReproducible": true,
      "bothStagesRecorded": true,
      "breakTestBatched": true,
      "breakTestDiffers": true,
      "comfyuiSourcesMatch": true,
      "configurationMatch": true,
      "decoderMatch": true,
      "memoryPolicyMatch": true,
      "observeArmsOff": true,
      "packConsistent": true,
      "packIsCheckout": true,
      "packVerified": true,
      "repeatReproducesTwin": true,
      "seedsMatch": true,
      "tapsVerified": true,
      "videoArmIsTwin": true,
      "videoObserveIsTwin": true,
      "videoReproducible": true
    },
    "cockpit": "http://fixture.invalid",
    "finishedAt": "2026-09-30T00:10:00Z",
    "gated": {
      "breakTest": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
      "clipAudioFromSampler": true,
      "cockpitTaps": {
        "comfyuiSourcesMatch": {
          "arm": true,
          "breaktest": true,
          "observe": true
        },
        "comfyuiSourcesMismatched": {},
        "expected": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
        "loaded": {
          "arm": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "breaktest": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "observe": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8"
        }
      },
      "expectedRevisions": {
        "arm": "ltx25-lab-prism-t2v-two-stage-adapter@sha256:9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e",
        "breaktest": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest@sha256:319f15b2109f6fdd5a886d8503d8f3cb9512984855d16ac96bf5ebc38fcf5cff",
        "observe": "ltx25-lab-prism-t2v-two-stage-adapter@sha256:9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e",
        "repeat": "ltx25-lab-t2v-two-stage-adapter@sha256:c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510",
        "twin": "ltx25-lab-t2v-two-stage-adapter@sha256:c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510"
      },
      "lane": "t2v-adapter",
      "prism": "ltx25-lab-prism-t2v-two-stage-adapter",
      "twin": "ltx25-lab-t2v-two-stage-adapter"
    },
    "note": "For t2v-adapter this PASS concerns only the exact composed manifest and non-observer bindings in runs.*.configuration; it does not authorize a package-wide or other-adapter certification. Seeds, digests and taps are read from each Run's receipt. A PASS certifies the one prism package named in `certifies`, at the cockpit-taps hash and template revisions in `gated`, for the streams in `scope` only, and no other lane, package, pack or stream: scope \"video\" says nothing about audio, and `audio` says why no audio claim was made (the lane's clip carries its input song, no take had an audio stream, the untapped twin's own Reproduce did not decode to its audio, or the break-test's audio did not differ from the twin's). It is one seed on one picture: a second seed is a second gate (AGENTS.md \u00a78au).",
    "reason": "every check held",
    "request": {
      "adapterSha256": "7777777777777777777777777777777777777777777777777777777777777777",
      "adapterStrength": 1.0,
      "arm": "deaf",
      "audioStartSeconds": null,
      "geometry": [
        1920,
        1088,
        5.0,
        24
      ],
      "imageSha256": null,
      "lane": "t2v-adapter",
      "seed": 424242,
      "songSha256": null
    },
    "runs": {
      "arm": {
        "arms": {
          "prismArmDeaf": 1,
          "prismArmMute": 0,
          "prismArmNegative": 0,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "6729080dac3d1d31c04e219d7c2a5e0f79a292bd14e6372550a39ca1c5fdf1be",
          "slots": {
            "adapter": "cockpit/7777777777777777777777777777777777777777777777777777777777777777.safetensors",
            "adapterStrength": 1,
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage-adapter@sha256:9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage-adapter",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage-adapter",
        "pixelFormat": "yuv420p",
        "runId": "c008fa18-174a-4a7e-ab30-1aae9edbf741",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [
            "deaf"
          ],
          "breakTestBatches": [],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 38,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "breaktest": {
        "arms": {
          "prismArmDeaf": 0,
          "prismArmMute": 0,
          "prismArmNegative": 1,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "fa7c4d35747b67e41cc6fa6a118ee156acb8ab2a35746c1873f12c17d5632b5b",
        "configuration": {
          "manifestSha256": "6729080dac3d1d31c04e219d7c2a5e0f79a292bd14e6372550a39ca1c5fdf1be",
          "slots": {
            "adapter": "cockpit/7777777777777777777777777777777777777777777777777777777777777777.safetensors",
            "adapterStrength": 1,
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest@sha256:319f15b2109f6fdd5a886d8503d8f3cb9512984855d16ac96bf5ebc38fcf5cff",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
        "pixelFormat": "yuv420p",
        "runId": "7c1f7036-8ab9-4f35-8305-ceca5cb39260",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [
            "negative"
          ],
          "breakTestBatches": [
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ],
            [
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ],
              [
                2
              ]
            ]
          ],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 38,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ef898a89953ce515a862696f8b4b0a538e06e4d2ad3b94fe987db765db4e413c"
      },
      "observe": {
        "arms": {
          "prismArmDeaf": 0,
          "prismArmMute": 0,
          "prismArmNegative": 0,
          "prismArmProbe": 0,
          "prismArmUnprompted": 0
        },
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "6729080dac3d1d31c04e219d7c2a5e0f79a292bd14e6372550a39ca1c5fdf1be",
          "slots": {
            "adapter": "cockpit/7777777777777777777777777777777777777777777777777777777777777777.safetensors",
            "adapterStrength": 1,
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-prism-t2v-two-stage-adapter@sha256:9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-prism-t2v-two-stage-adapter",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-prism-t2v-two-stage-adapter",
        "pixelFormat": "yuv420p",
        "runId": "8f399777-6baf-467c-be25-41d8dd430e4f",
        "seeds": [
          424242,
          42
        ],
        "taps": {
          "arms": [],
          "breakTestBatches": [],
          "comfyuiSourcesMatch": true,
          "comfyuiSourcesMismatched": [],
          "files": 26,
          "pack": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
          "packVerified": true,
          "problems": [],
          "stages": [
            "stage1",
            "stage2"
          ],
          "verified": true
        },
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "repeat": {
        "arms": {},
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "6729080dac3d1d31c04e219d7c2a5e0f79a292bd14e6372550a39ca1c5fdf1be",
          "slots": {
            "adapter": "cockpit/7777777777777777777777777777777777777777777777777777777777777777.safetensors",
            "adapterStrength": 1,
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-t2v-two-stage-adapter@sha256:c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-t2v-two-stage-adapter",
          "parentRunId": "4bf9a062-6555-455e-98b3-b5fd96cd5ef6",
          "relation": "retry-of"
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-t2v-two-stage-adapter",
        "pixelFormat": "yuv420p",
        "runId": "1a4b65f7-4e87-4009-b683-522b8b8423b7",
        "seeds": [
          424242,
          42
        ],
        "taps": null,
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      },
      "twin": {
        "arms": {},
        "audio": "6a879723965789c4151412e10839c6ed9b9dc6a17372f7ce32d37dd6be28a29a",
        "configuration": {
          "manifestSha256": "6729080dac3d1d31c04e219d7c2a5e0f79a292bd14e6372550a39ca1c5fdf1be",
          "slots": {
            "adapter": "cockpit/7777777777777777777777777777777777777777777777777777777777777777.safetensors",
            "adapterStrength": 1,
            "bitDepth": 8,
            "durationSeconds": 5,
            "fps": 24,
            "height": 1088,
            "negativePrompt": "",
            "prompt": "A kettle begins to whistle on a gas ring.\n",
            "saveCrf": 23,
            "seed": 424242,
            "stage2Ladder": "0.85, 0.7250, 0.4219, 0.0",
            "stage2Sampler": "euler_ancestral",
            "stage2Seed": 42,
            "width": 1920
          }
        },
        "decoder": "ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/  Copyright (c) 2000-2024 the FFmpeg developers",
        "expectedRevision": "ltx25-lab-t2v-two-stage-adapter@sha256:c2e0d637ac161c6369667089afa522f3c2f588b659f6ca03d30402655428b510",
        "frames": 25,
        "lineage": {
          "packageId": "ltx25-lab-t2v-two-stage-adapter",
          "parentRunId": null,
          "relation": null
        },
        "memoryPolicy": "studio",
        "packageId": "ltx25-lab-t2v-two-stage-adapter",
        "pixelFormat": "yuv420p",
        "runId": "4bf9a062-6555-455e-98b3-b5fd96cd5ef6",
        "seeds": [
          424242,
          42
        ],
        "taps": null,
        "video": "ee0834fd19ddcc23c16c7d4ae897c1541fa747df9e1968eb26a4ef899122cb5c"
      }
    },
    "schema": "prism-parity/v3",
    "scope": "video+audio",
    "startedAt": "2026-09-30T00:00:00Z",
    "verdict": "PASS"
  }
};
