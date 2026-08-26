import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { assertTrustedServer } from './_trustedServer';

/* Reads below are PUBLIC and stay public: the catalog is what the MCP
 * server and the demo surfaces are for. Every WRITE carries `adminKey`
 * and is refused without it -- see convex/_trustedServer.ts. */

export const getAll = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query('merchantProducts').collect();
  },
});

export const getById = query({
  args: { id: v.id('merchantProducts') },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const create = mutation({
  args: {
    storeName: v.string(),
    storeLocation: v.string(),
    productName: v.string(),
    productCategory: v.string(),
    subCategory: v.optional(v.string()),
    unit: v.string(),
    baseRate: v.number(),
    currency: v.string(),
    formula: v.string(),
    variables: v.array(
      v.object({
        name: v.string(),
        label: v.optional(v.string()),
        role: v.string(),
        min: v.number(),
        max: v.number(),
        hint: v.string(),
      })
    ),
    constants: v.any(),
    imageUrl: v.string(),
    developerNote: v.string(),
    demo_enabled: v.optional(v.boolean()),
    adminKey: v.string(),
  },
  handler: async (ctx, args) => {
    assertTrustedServer(args.adminKey);
    const { adminKey: _adminKey, ...fields } = args;
    return await ctx.db.insert('merchantProducts', fields);
  },
});

export const update = mutation({
  args: {
    id: v.id('merchantProducts'),
    storeName: v.string(),
    storeLocation: v.string(),
    productName: v.string(),
    productCategory: v.string(),
    subCategory: v.optional(v.string()),
    unit: v.string(),
    baseRate: v.number(),
    currency: v.string(),
    formula: v.string(),
    variables: v.array(
      v.object({
        name: v.string(),
        label: v.optional(v.string()),
        role: v.string(),
        min: v.number(),
        max: v.number(),
        hint: v.string(),
      })
    ),
    constants: v.any(),
    imageUrl: v.string(),
    developerNote: v.string(),
    demo_enabled: v.optional(v.boolean()),
    adminKey: v.string(),
  },
  handler: async (ctx, args) => {
    assertTrustedServer(args.adminKey);
    const { id, adminKey: _adminKey, ...fields } = args;
    await ctx.db.patch(id, fields);
  },
});

export const remove = mutation({
  args: { id: v.id('merchantProducts'), adminKey: v.string() },
  handler: async (ctx, args) => {
    assertTrustedServer(args.adminKey);
    await ctx.db.delete(args.id);
  },
});
