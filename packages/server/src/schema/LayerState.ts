import { schema, t, type SchemaType } from '@colyseus/schema';
import { CreatureState } from './CreatureState.ts';
import { PickupState } from './PickupState.ts';
import { PlayerState } from './PlayerState.ts';

export const LayerState = schema(
  {
    layerId: t.uint32().default(1),
    players: t.map(PlayerState),
    creatures: t.map(CreatureState),
    pickups: t.map(PickupState),
  },
  'LayerState',
);
export type LayerState = SchemaType<typeof LayerState>;
