import {
    Block,
    BlockComponentPlayerBreakEvent,
    BlockComponentPlayerPlaceBeforeEvent,
    BlockPermutation,
    CustomComponentParameters,
    Direction,
    EntityComponentTypes,
    EquipmentSlot,
    GameMode,
    ItemStack,
    ItemComponentUseOnEvent,
    Player,
    system,
} from "@minecraft/server";

const DOUBLE_SLAB_STATE = "mkt:double_slab";
const BLACK_USE_TICKS = 5;
const blockUserFilterMap = new Map<string, number>();

type VSlabCombineParameters = {
    item: string;
    sound: string;
};

class VSlabCombineComponent {
    readonly itemId: string;
    readonly soundId: string;

    constructor(component: CustomComponentParameters) {
        const parameters = component.params as VSlabCombineParameters;
        this.itemId = parameters.item;
        this.soundId = parameters.sound;
    }

    // Check if the given itemId matches the slab's itemId.
    isCorrectItem(itemId: string): boolean {
        return itemId === this.itemId;
    }

    // Check if the given block is a single slab of the correct type.
    isSingleSlab(block: Block | undefined): block is Block {
        return block !== undefined
            && block.typeId === this.itemId
            && block.permutation.getAllStates()[DOUBLE_SLAB_STATE] === false;
    }

    // Check if the given block is a single slab of the correct type and can be combined with another slab.
    canCombine(block: Block | undefined, itemId: string): block is Block {
        return this.isCorrectItem(itemId) && this.isSingleSlab(block);
    }

    // Convert the given single slab block into a double slab block.
    convertToDouble(block: Block, player: Player): boolean {
        // Check if the block is a single slab before converting!
        if (!this.isSingleSlab(block)) {
            return false;
        }

        const states = block.permutation.getAllStates();
        block.setPermutation( BlockPermutation.resolve(block.typeId, { ...states, [DOUBLE_SLAB_STATE]: true, } ) );

        if (block.isWaterlogged) {
            block.setWaterlogged(false);
        }
        block.dimension.playSound(this.soundId, block.center());

        return true;
    }

    // will need to rework once we get offhand support, but for now this is fine
    consumeOne(player: Player): void {
        const equipment = player.getComponent(EntityComponentTypes.Equippable);
        const heldItem = equipment?.getEquipment(EquipmentSlot.Mainhand);

        if ((undefined !== equipment) && (undefined !== heldItem))
        {
            if (heldItem.amount > 1) 
            {
                heldItem.amount -= 1;
                equipment.setEquipment(EquipmentSlot.Mainhand, heldItem);
            }
            else
            {
                equipment.setEquipment(EquipmentSlot.Mainhand, undefined);
            }
        }
    }
}

// Get the block adjacent to the given block in the direction of the face.
function getAdjacentBlockAfter(block: Block, face: Direction): Block | undefined {
    switch (face) {
        case Direction.Up:    return block.above();
        case Direction.Down:  return block.below();
        case Direction.North: return block.north();
        case Direction.South: return block.south();
        case Direction.East:  return block.east();
        case Direction.West:  return block.west();
    }
}   /* getAdjacentBlockAfter() */

// Get the block adjacent to the given block in the opposite direction of the face.
function getAdjacentBlockBefore(block: Block, face: Direction): Block | undefined {
    switch (face) {
        case Direction.Up:    return block.below();
        case Direction.Down:  return block.above();
        case Direction.North: return block.south();
        case Direction.South: return block.north();
        case Direction.East:  return block.west();
        case Direction.West:  return block.east();
    }
}   /* getAdjacentBlockBefore() */

// This function adds a block to the blockUserFilterMap with the current tick as its value.
// It returns a unique key for the block based on its dimension and coordinates. 
// After BLACK_USE_TICKS + 1 ticks, it checks if the block is still in the map and removes 
// it if it is, preventing further interactions with that block for a short period of time.
function addBlockTracker(block: Block): string {
    const key = `${block.dimension.id}:${block.x},${block.y},${block.z}`;
    const tick = system.currentTick;
    blockUserFilterMap.set(key, tick);
    system.runTimeout(() => { if (blockUserFilterMap.get(key) === tick) { blockUserFilterMap.delete(key); } }, (BLACK_USE_TICKS+1));

    return key;
}   /* addBlockTracker() */

function beforeOnPlayerPlace( event: BlockComponentPlayerPlaceBeforeEvent, component: CustomComponentParameters ): void {
    const slab         = new VSlabCombineComponent(component);
    const player       = event.player;
    const clicked      = getAdjacentBlockBefore(event.block, event.face);
    const placedItemId = event.permutationToPlace.type.id;

    if ((undefined !== player) && slab.canCombine(clicked, placedItemId)) 
    {
        const direction = clicked.permutation.getAllStates()["minecraft:cardinal_direction"];

        if ( (direction === "east" && event.face === Direction.West) || 
             (direction === "west" && event.face === Direction.East) ||
             (direction === "north" && event.face === Direction.South) ||
             (direction === "south" && event.face === Direction.North) )
        {
            event.cancel = true;
            addBlockTracker(clicked);

            system.run(() => { 
                if ( slab.convertToDouble(clicked, player) ) {
                    if ( GameMode.Creative !== player.getGameMode() ) {
                        slab.consumeOne(player);
                    }
                }
            } );
            return;
        }
    }

    addBlockTracker(event.block);
}   /* beforeOnPlayerPlace() */

function onPlayerBreak(event: BlockComponentPlayerBreakEvent): void {
    // ignore creative mode players as these just delete blocks and don't drop items
    if (( undefined !== event.player ) && ( GameMode.Creative !== event.player.getGameMode())) 
    {
        // if double slap we spawnan extra item drop (to save making twice as many loot tables)
        if (true === event.brokenBlockPermutation.getAllStates()[DOUBLE_SLAB_STATE] )
        {
            const { x, y, z } = event.block.location;
            event.dimension.spawnItem(new ItemStack(event.brokenBlockPermutation.type.id), { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
        }
    }
}   /* onPlayerBreak() */

function getBlockTarget(block: Block, blockAfter: Block | undefined, face: Direction, slab: VSlabCombineComponent, itemId: string): Block | undefined {
    if (slab.canCombine(blockAfter, itemId)) 
    {
        return blockAfter;
    }
    else if (slab.canCombine(block, itemId)) 
    {
        const direction = block.permutation.getAllStates()["minecraft:cardinal_direction"];

        if ( (direction === "east"  && face === Direction.West) || 
             (direction === "west"  && face === Direction.East) ||
             (direction === "north" && face === Direction.South) ||
             (direction === "south" && face === Direction.North) )
        {
            return block;
        }
    }
    return undefined;
}   /* getBlockTarget() */

function onUseOn(event: ItemComponentUseOnEvent, component: CustomComponentParameters): void {
    const slab = new VSlabCombineComponent(component);
    const player = event.source instanceof Player ? event.source : undefined;
    const itemId = event.itemStack.typeId;

    if ((undefined !== player) && slab.isCorrectItem(itemId)) 
    {
        const blockAfter = getAdjacentBlockAfter(event.block, event.blockFace);
        let target: Block | undefined = undefined;

        target = getBlockTarget(event.block, blockAfter, event.blockFace, slab, itemId);
        if (undefined !== target) {
            const targetKey = addBlockTracker(target);

            system.runTimeout(() => {
                const lastUsed = blockUserFilterMap.get(targetKey);
                if (lastUsed === undefined || system.currentTick - lastUsed > BLACK_USE_TICKS) 
                {
                    if (slab.convertToDouble(target, player)) 
                    {
                        if (GameMode.Creative !== player.getGameMode()) 
                        {
                            slab.consumeOne(player);
                        }
                    }
                }                
            }, 1);
        }
    }
}   /* onUseOn() */

system.beforeEvents.startup.subscribe((init) => {
    init.blockComponentRegistry.registerCustomComponent("mkt:vslab", { beforeOnPlayerPlace, onPlayerBreak, });
    init.itemComponentRegistry.registerCustomComponent("mkt:vslab", { onUseOn, });
});
