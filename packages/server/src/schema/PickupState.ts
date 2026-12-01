import { schema, t, type SchemaType } from '@colyseus/schema';

export const PickupState = schema(
  {
    x: t.float64().default(0),
    y: t.float64().default(0),
    z: t.float64().default(0),
    kind: t.string().default('amber_shard'),
    /** Tamanho (PICKUP_SIZES): define a quantidade entregue. */
    size: t.string().default('pequeno'),
    /** Falso enquanto espera para reaparecer. */
    active: t.boolean().default(true),
  },
  'PickupState',
);
export type PickupState = SchemaType<typeof PickupState>;
