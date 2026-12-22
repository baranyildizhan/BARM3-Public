import type { ProjectType } from './types.js';

export interface FormatRules {
  label: string;
  /** box: GeckoLib/Bedrock box UV, per_face: Java blok/eşya modeli */
  uvMode: 'box' | 'per_face';
  /** Küpler mutlaka bir kemiğe ait olmalı (Bedrock geometrisi). */
  requiresBone: boolean;
  /** Kemik dönüşü / pivotu anlamlı mı. */
  boneTransforms: boolean;
  /** Java: tek eksen, -45..45, 22.5° adım. */
  restrictedRotation: boolean;
  /** Java: koordinatlar bu aralıkta olmalı. */
  bounds: [number, number] | null;
  /** Java: doku kare olmalı (aksi halde Minecraft animasyonlu doku sanar). */
  squareTexture: boolean;
  /** Blockbench .bbmodel meta.model_format */
  blockbenchFormat: string;
}

export const FORMATS: Record<ProjectType, FormatRules> = {
  geckolib_entity: {
    label: 'GeckoLib 5 canlı (entity)',
    uvMode: 'box',
    requiresBone: true,
    boneTransforms: true,
    restrictedRotation: false,
    bounds: null,
    squareTexture: false,
    blockbenchFormat: 'animated_entity_model',
  },
  geckolib_item: {
    label: 'GeckoLib 5 eşya (animasyonlu item)',
    uvMode: 'box',
    requiresBone: true,
    boneTransforms: true,
    restrictedRotation: false,
    bounds: null,
    squareTexture: false,
    blockbenchFormat: 'animated_entity_model',
  },
  java_block: {
    label: 'Java blok modeli (1.21.4+)',
    uvMode: 'per_face',
    requiresBone: false,
    boneTransforms: false,
    restrictedRotation: true,
    bounds: [-16, 32],
    squareTexture: true,
    blockbenchFormat: 'java_block',
  },
  java_item: {
    label: 'Java eşya modeli (1.21.4+ item definition)',
    uvMode: 'per_face',
    requiresBone: false,
    boneTransforms: false,
    restrictedRotation: true,
    bounds: [-16, 32],
    squareTexture: true,
    blockbenchFormat: 'java_block',
  },
};

export const JAVA_ROTATION_ANGLES = [-45, -22.5, 0, 22.5, 45];
