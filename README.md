# Vortex Skyblock resource pack (branch `skyblock`)

This branch is ONLY for the Vortex Skyblock server (Folia 26.1.2, pack format 84; 26.3 clients via ViaVersion, format
97.1, are inside the range too). It shares no history with `main`, which holds the Prisons (1.12.2) pack
`vortex-skins.zip`; Prisons is unaffected by anything here.

- `vortex-skyblock.zip`: the built pack the Skyblock server offers to players (prompted, not forced).
- `assets/`, `pack.mcmeta`: the sources.

How the custom ores work (mining module, `look.mode: overlay`):

- Every ore node is a distinct vanilla block (amethyst block, raw gold block, emerald block, lapis block, redstone block,
  obsidian, calcite, glowstone, crying obsidian, end stone bricks; depleted = smooth basalt). That is what players
  without this pack and Bedrock players see. No vanilla block is retextured (no blockstate overrides).
- On top of each node the server puts an item display, a hair larger than the block, holding the same vanilla block
  item with a `custom_model_data` string: `vortex:ore/<ore>` or `vortex:ore/<ore>_depleted`.
- `assets/minecraft/items/<vanilla item>.json` selects on that string (`minecraft:select` on
  `minecraft:custom_model_data`) and falls back to the unchanged vanilla definition, so the pack draws the custom ore
  (`vortex:block/ore/<ore>[_depleted]`) and everything else stays vanilla.
- Items use the same mechanism: ore drops `vortex:item/<ore>` (on their vanilla item, e.g. amethyst shard), Ore Seeds
  `vortex:seed/<ore>` (on the ore's vanilla block), Dungeon Shards `vortex:shard/<zone>` (amethyst shard). Without the
  pack they are the plain vanilla items, never a missing texture.
- `assets/vortex/items/*` are the old `item_model` definitions, kept only so items made by mining 1.0/1.1 still render
  for pack users until the server rebuilds them (it does on join).

How the prestige crops look (crops module 1.7, economy-version 4: Golden Wheat, Frost Melon, Moon Pumpkin, Crystal Cane,
Star Cactus, Sunroot, Glow Bamboo, Ember Wart, Void Chorus):

- Every prestige seed and crop is its vanilla item (wheat seeds, melon slice, pumpkin, sugar cane, cactus, carrot, bamboo,
  nether wart, chorus flower / fruit...) with a `custom_model_data` string: seeds `vortex:crop_seed/<crop>`, crops
  `vortex:crop/<crop>`. `assets/minecraft/items/<vanilla item>.json` selects on it and falls back to the vanilla model.
- Overlays: near a player who loaded this pack the server puts one item display on each prestige plant (hidden from
  everyone else), holding the crop's seed item with `vortex:crop_overlay/<crop>`: a sparkle cross
  (`vortex:block/crop_overlay/<crop>`, parent `minecraft:block/cross`) over the vanilla plant. The plants themselves stay
  untouched vanilla blocks.
- Moon Pumpkin and Star Cactus use the vanilla pumpkin / cactus block models with recoloured textures, the Void Chorus
  seed the chorus flower model; everything else is a flat 16x16 recolour of the vanilla art.
- `tools/PackGen.java` made them from the vanilla 26.x art: `java tools/PackGen.java <vanilla assets/minecraft> .`
  (it refuses to overwrite an item definition that already exists).

The ore blocks (`textures/block/ore`, live and depleted) keep their original art. The ore drop icons
(`textures/item/ore`) come from `tools/OrePackGen.js`, which reads no vanilla art (`node tools/OrePackGen.js . [preview.png
[older pack root ...]]`; the older roots only feed the before / after preview):

- The icons are drawn to match their names (an amethyst cluster on rock, a raw topaz nugget, a jade chunk, a cut sapphire
  and ruby, a polished onyx slab, a moonstone cabochon, sunstone, a void shard, a star fragment) on hue-shifted 8-tone
  palettes: an outline lighter on the lit side, light bouncing back inside the shadow side, highlights and sparkles.
- Richness rises with the tier: rough Amethyst / Topaz / Jade; Sapphire and Ruby brilliant-cut (table, star and girdle
  facets, light leaving through the far facets) and a polished banded Onyx, each with a sparkle; Moonstone, Sunstone,
  Voidstone and Starfall animate (`.png.mcmeta`, interpolated): a slow glint sweeping across, their own light (a blue
  sheen, glitter, a pulsing crack, a breathing core) and twinkling sparkles.

Rebuild the zip after changing art:

    rm -f vortex-skyblock.zip && "C:/Program Files/Java/jdk-26.0.1/bin/jar.exe" --create --no-manifest --file vortex-skyblock.zip pack.mcmeta assets

then put the zip's sha1 into the server's `ResPack.yml`.

How the logging trees look (logging module 1.0: AppleWood, Silver Birch, Alpine, Willow, Cherry Blossom, Ironbark, Elder
Jungle, Soulwood, Christmas Tree):

- Custom saplings and the logging drops are vanilla items with a `custom_model_data` string: saplings
  `vortex:logging/sapling/<tree>` (on the vanilla sapling / crimson fungus), drops `vortex:logging/<drop>` (Resin on
  resin_clump, Ward Sap on honeycomb, Wardfruit on apple, Heartwood on creaking_heart, Spawner Essence on ghast_tear).
- The trees are vanilla logs and leaves. Near a player who loaded this pack the server puts an item display a hair
  larger than each log / leaves block (hidden from everyone else) holding the vanilla block item with
  `vortex:logging/log/<tree>` (`vortex:block/logging/<tree>_log`, a cube_column with recoloured bark) or
  `vortex:logging/leaves/<tree>` (`vortex:block/logging/<tree>_leaves`, untinted recoloured foliage).
- `tools/LoggingPackGen.java` made them from the vanilla 26.x art: `java tools/LoggingPackGen.java <vanilla assets/minecraft> .`
  (it only rewrites item definitions it made itself).

How the placeable custom blocks look (recipes module 1.1: Vortex Workbench; gear module 1.1: Dungeon Forge block):

- The item is the vanilla block item (crafting table / smithing table) with a `custom_model_data` string:
  `vortex:workbench` / `vortex:dungeon_forge`. `assets/minecraft/items/crafting_table.json` and `smithing_table.json`
  select on it and fall back to the unchanged vanilla model, so plain crafting / smithing tables stay vanilla.
- Placed, the block stays a vanilla crafting / smithing table (what Bedrock players and players without the pack see).
  The server puts one item display a hair larger than the block on it (as the ore overlays) holding the same block item
  with the same string, so the pack draws `vortex:block/workbench` / `vortex:block/dungeon_forge` (cube models with
  recoloured vanilla art) over it. The Trait Forge story area of every island has a Dungeon Forge block too.
- `tools/BlocksPackGen.java` made them from the vanilla 26.x art: `java tools/BlocksPackGen.java <vanilla assets/minecraft> .`
  (it only rewrites the two item definitions it made itself).

How the Dungeon Gear tools look (gear module 1.2: Dungeon Sword, Axe and Pickaxe, tiers I-VII = dungeon zones 1-7):

- Every gear piece is its NETHERITE_* item with a `custom_model_data` string `vortex:gear/<piece>_<tier>` (piece
  `sword` / `axe` / `pickaxe`, tier `1`..`7`). `assets/minecraft/items/netherite_sword.json`, `netherite_axe.json` and
  `netherite_pickaxe.json` select on it and fall back to the vanilla netherite model, so plain netherite tools and
  players without the pack see vanilla.
- The models `vortex:item/gear/<piece>_<tier>` (parent `minecraft:item/handheld`) use original 16x16 art in the zone's
  colours (Amethyst, Topaz, Jade, Sapphire, Ruby, Void, Starfall). Higher tiers get fittings, gems, longer guards,
  bigger heads and glowing fullers / edges / veins, and tier VII gets sparkles.
- The armour needs nothing in the pack: gear gives each tier its own vanilla trim (material + pattern), which already
  shows on the inventory icon and when worn.
- The Dungeon Shards (`vortex:shard/<zone>` on the amethyst shard: dungeon drops, the hub's floating shards and Shard
  Trader trades, the Recipe Book and spawner icons, and the old `item_model` items through `assets/vortex/items/shard/*`)
  use the same zone palette: one faceted crystal per zone (Amethyst, Topaz, Jade, Sapphire, Ruby, Void, Starfall), with
  a glowing ridge from zone 5 and sparkles in zone 7. The models `vortex:item/shard/<zone>` are unchanged.
- `tools/GearPackGen.js` draws them pixel by pixel and reads no vanilla art: `node tools/GearPackGen.js . [preview.png]`
  (it merges its cases into the netherite / amethyst shard item definitions and keeps every other case there).

How the Rainbow and Vortex sets look (gear 1.4: the Starfall raid's best-in-slot sets, helmet, chestplate, leggings,
boots, sword, pickaxe and axe each):

- Every piece is its NETHERITE_* item with a `custom_model_data` string `vortex:gear/<set>_<piece>` (set `rainbow` /
  `vortex`). `assets/minecraft/items/netherite_<piece>.json` selects on it next to the Dungeon Gear cases and falls back to
  vanilla; the armour falls back to the vanilla trim select, so trimmed Dungeon armour keeps its trim icons.
- The models `vortex:item/set/<set>_<piece>` are real 3D models: cuboids, some turned 22.5 or 45 degrees, with glowing
  parts (`light_emission`). Rainbow is prismatic crystal with white-gold fittings, gem inlays, a wrapped grip and floating
  shards. Vortex is dark netherite with burning void edges and fullers, spikes and a swirling vortex eye. The armour icons
  are small 3D pieces seen from three-quarters. The tools have a stepped cross-section (an outer slab, an inset inner
  slab about twice as deep, a core / fuller deeper still; edges thinner, gems and the vortex eye proud of it all) so
  they read as solid from the side. The tools are built upright; their hand transforms are the vanilla
  handheld ones with that turn folded in, and the inventory / item frame scale is fitted to the slot.
- Each model has one texture (its faces packed at 2 px per model unit, all frames stacked), animated by its
  `.png.mcmeta` (interpolated). Rainbow's colours flow along the piece with a shimmer sweep (20 frames x 5 ticks); Vortex
  pulses and its eye turns (16 frames x 4 ticks).
- Worn: the armour's equippable asset `vortex:<set>` is `assets/vortex/equipment/<set>.json` (humanoid +
  humanoid_leggings layers, 64x32 textures under `textures/entity/equipment/`). Rainbow: crystal plates running through
  the spectrum from helm to boots, white-gold trim, gems in the opposite colour. Vortex: dark netherite plates, a burning
  T visor, a void core on the chest, runes and glowing seams.
- The shards (the gear module's `vortex:shard/rainbow` on PRISMARINE_SHARD, `vortex:shard/vortex` on ECHO_SHARD) are 3D
  crystal clusters too (`vortex:item/set/<set>_shard`, cases merged into `prismarine_shard.json` / `echo_shard.json`):
  Rainbow a prismatic cluster with a glowing spine, a heart gem and floating shards; Vortex a dark cracked crystal with a
  burning core, the vortex eye and glowing spikes. Their glowing parts are full-bright, both animate like their sets.
- `tools/SetPackGen.js` builds all of it and reads no vanilla art: `node tools/SetPackGen.js . [preview.png [tools.png
  [older pack root]]] [--shards=shards.png]` (it merges its cases into the item definitions and keeps every other case).
  `tools/SetPreview.js` renders the preview sheets: inventory icons, three-quarter views, the worn sets on a player holding
  the tools through the third-person transforms, first person and the hotbar; tools.png shows the tools close up,
  edge-on included, next to an older pack's tools edge-on when one is given; shards.png the shards. The first, thinner
  tools are the local tag `sets-thin-tools`.

The Star Eater's voice and sound effects (raids 1.2.1: BossVoice plays `vortex:boss.star_eater.<id>`):

- `assets/vortex/sounds.json` holds 16 events (intro, stage2, stage3, supercharge_start, supercharge_broken,
  blinding_pulse, goon_call, eclipse_shield, echoes, rage, rainbow_form, enrage_low, taunt_kill, death, grunt, hurt), each
  with a subtitle in `assets/vortex/lang/en_us.json`; the files are `assets/vortex/sounds/boss/star_eater/*.ogg`, OGG
  Vorbis, mono (positional), 44.1 kHz. Recordings with several takes of a line (supercharge_start 3, rage 4) and the three
  grunts are variants of one event (the game picks one); hurt has the five bone hits. Clips over 6 s stream.
- `tools/BossSoundGen.js` makes them from the owner's recordings: `node tools/BossSoundGen.js <folder with the recordings>
  . [copy folder]` (cut, mono, leading / trailing silence trimmed with laughs and sighs inside a line kept, a gentle
  compressor on the voice, two-pass loudnorm to -16 LUFS voice / -20 LUFS bone hits, Vorbis quality 5).
