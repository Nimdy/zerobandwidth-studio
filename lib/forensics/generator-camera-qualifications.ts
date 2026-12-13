/** Reviewed source-generation authority, not a caller-provided synthetic flag.
 * New fixtures require separate qualification. These pins refer to immutable D2
 * acquisitions; no historical F4 solve is used to grant generator authority. */
export const QUALIFIED_GENERATOR_FIXTURES = [
{
  "id": "controlled-arc-d2/20261002",
  "sourceKind": "controlled-synthetic",
  "caseId": "44b2922e-0c56-4b26-b0d5-0c3ad09c5d84",
  "fixtureId": "7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118",
  "preparedDatasetId": "e4d2e6f9-d1d9-4543-ac8a-d90788ea9498",
  "cameraCase": "arc",
  "coordinateConvention": "right-handed x-right y-down z-forward; worldToCamera=R*world+t",
  "sourceGeneratorSha256": "7f73939efe2102bbaca958e21fc810b50dbd88e933c37f242f7dffd67fb7eea3",
  "rendererSha256": "41f3eb7a7218c0c4539a4fe5fa26fd58710ad17140b92cb2124da26ce8d384e4",
  "oracleSourceSha256": "8680b60d381bcb771c549edaadbc4cf33d3c92b5ac151ebeae94f301912979d0",
  "cameraProjectionSha256": "92097a41d66d5e1c62f62bad5543cde3dc91790eb53852e687a86392bf8a1013",
  "sceneDefinitionSha256": "6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5",
  "width": 512,
  "height": 384,
  "frameCount": 12,
  "split": {
    "train": [
      0,
      1,
      3,
      4,
      6,
      7,
      9
    ],
    "validation": [
      10
    ],
    "held-out": [
      2,
      5,
      8,
      11
    ]
  },
  "evidence": {
    "fixture": {
      "evidenceId": "5581cd67-aa75-428c-b2f8-2823a6efd88c",
      "sha256": "4a866a69a7bdfbaf2a82badad78ecfefbfbbb53f0bbcf67e856d385bc7c1a832",
      "byteLength": 26062
    },
    "preparedDataset": {
      "evidenceId": "c9c53c62-ab46-4a61-8d58-7568d7871396",
      "sha256": "46be65dcabc6cc891f814c2240ab10c9a161047651a73c71d15ddf80dbbcc458",
      "byteLength": 5410
    },
    "cameras": {
      "evidenceId": "db85934e-adf2-42e8-bf85-cb78df5ffff7",
      "sha256": "8818f43c99af4ee2392d4c694bfee77c7892f102bbd2b3abc7c915471bb1a23a",
      "byteLength": 286464
    },
    "cameraProjection": {
      "evidenceId": "c044ed45-b12e-46ec-ad70-aa30c391d34b",
      "sha256": "92097a41d66d5e1c62f62bad5543cde3dc91790eb53852e687a86392bf8a1013",
      "byteLength": 8805
    },
    "scene": {
      "evidenceId": "88db3f70-8525-4ce7-9d66-a5e0d0819946",
      "sha256": "6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5",
      "byteLength": 7362
    },
    "validation": {
      "evidenceId": "852ff36e-9980-47bd-9444-4c83f284dc92",
      "sha256": "1f233a92e85684b6fc6333117e36d63af0cf23a58fb31f46c32157e6bb2c1f26",
      "byteLength": 25226
    },
    "publication": {
      "evidenceId": "9820dd5d-0100-4a64-8471-7aa4578a3dc3",
      "sha256": "b963c66c054977700f21239b06ce8c36749fbe5697fab68c80d4ccdf4c2f1dfb",
      "byteLength": 74572
    }
  }
}
] as const;

export type GeneratorFixtureQualification = (typeof QUALIFIED_GENERATOR_FIXTURES)[number];
