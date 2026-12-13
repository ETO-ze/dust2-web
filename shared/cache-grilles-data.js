// Original Cache vent entity and collision bindings. One-hit gameplay profile.
export const CACHE_GRILLES = {
  "schemaVersion": 1,
  "mapId": "de_cache",
  "sourceSha256": "a53d4294883fb2c51025cfa3d4208fa396494f9492ebd51ea7138e8a231aefcd",
  "physicsSha256": "e1b05ef5ad1428487581e25f2c05be654f56f43247bc4d113bcc3ad108d70e9a",
  "maskSha256": "97d3a115f4317407e16e5c9d83f901642569463921f6b01aaf4651e6fcbb2e20",
  "groupsSha256": "6907a7a01095a2a0d2d9f252e544306b283140d4227b6edcf5980beb00cf8888",
  "renderSha256": "01de68195efbce06e99ccc7d91cf26cc3f773d87ebd033f2239c92ed3142ccd9",
  "entitiesSha256": "7c176687039b5ce29a9f364bbbc96b598e55085f4d85266a23d2287257ea4afd",
  "initialHiddenNodeIndices": [],
  "objects": [
    {
      "id": "cache-vent-123804",
      "nodeIndices": [
        6001
      ],
      "nodeNames": [
        "newvent.unnamed_1"
      ],
      "restoredNodeIndices": [],
      "material": "metal",
      "health": 1,
      "origin": {
        "x": 9.50595,
        "y": 45.44695,
        "z": 7.0104
      },
      "bounds": {
        "min": {
          "x": 9.381692886352539,
          "y": 44.479949951171875,
          "z": 6.0078253746032715
        },
        "max": {
          "x": 9.597893714904785,
          "y": 46.39738464355469,
          "z": 8.012454986572266
        }
      },
      "firstTriangle": 1632087,
      "triangles": 24,
      "sourceEntity": {
        "hammeruniqueid": "123804",
        "model": "resource_name:\"models/de_cache_s2/newvent/newvent.vmdl\"",
        "origin": [
          374.25,
          -276.0,
          1789.25
        ],
        "angles": [
          0.0,
          90.0,
          0.0
        ],
        "@OnBreak": "OnlyOnce StartSound [PR#]106210_80_33344_19164_Cache.VentBreak2"
      }
    },
    {
      "id": "cache-vent-123807",
      "nodeIndices": [
        6002
      ],
      "nodeNames": [
        "newvent.unnamed_1"
      ],
      "restoredNodeIndices": [],
      "material": "metal",
      "health": 1,
      "origin": {
        "x": 13.836649999999999,
        "y": 45.44695,
        "z": 4.302125
      },
      "bounds": {
        "min": {
          "x": 12.834596633911133,
          "y": 44.479949951171875,
          "z": 4.17786169052124
        },
        "max": {
          "x": 14.839226722717285,
          "y": 46.39738464355469,
          "z": 4.394062519073486
        }
      },
      "firstTriangle": 1632111,
      "triangles": 24,
      "sourceEntity": {
        "hammeruniqueid": "123807",
        "model": "resource_name:\"models/de_cache_s2/newvent/newvent.vmdl\"",
        "origin": [
          544.75,
          -169.375,
          1789.25
        ],
        "angles": [
          0.0,
          0.0,
          0.0
        ],
        "@OnBreak": "OnlyOnce StartSound [PR#]106210_80_33344_19164_Cache.VentBreak"
      }
    }
  ]
};
