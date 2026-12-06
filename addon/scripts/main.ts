console.log("[mkt-blocks] Addon loaded");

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
const justPlaced = new Map<string, number>();

type SlabCombineParameters = {
    item: string;
    sound: string;
};

class SlabCombineComponent {
    readonly itemId: string;
    readonly soundId: string;

    constructor(component: CustomComponentParameters) {
        const parameters = component.params as SlabCombineParameters;
        this.itemId = parameters.item;
        this.soundId = parameters.sound;
    }

    isCorrectItem(itemId: string): boolean {
        return itemId === this.itemId;
    }

    isSingleSlab(block: Block | undefined): block is Block {
        return block !== undefined
            && block.typeId === this.itemId
            && block.permutation.getAllStates()[DOUBLE_SLAB_STATE] === false;
    }

    canCombine(block: Block | undefined, itemId: string): block is Block {
        return this.isCorrectItem(itemId) && this.isSingleSlab(block);
    }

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
        if ((undefined === equipment) || (undefined === heldItem)) {
            return;
        }

        if (heldItem.amount > 1) {
            heldItem.amount -= 1;
            equipment.setEquipment(EquipmentSlot.Mainhand, heldItem);
        } else {
            equipment.setEquipment(EquipmentSlot.Mainhand, undefined);
        }
    }
}

function throughFace(block: Block, face: Direction, opposite: boolean): Block | undefined {
    switch (face) {
        case Direction.Up:    return opposite ? block.below() : block.above();
        case Direction.Down:  return opposite ? block.above() : block.below();
        case Direction.North: return opposite ? block.south() : block.north();
        case Direction.South: return opposite ? block.north() : block.south();
        case Direction.East:  return opposite ? block.west() : block.east();
        case Direction.West:  return opposite ? block.east() : block.west();
    }
}

function keyOf(block: Block): string {
    return `${block.dimension.id}:${block.x},${block.y},${block.z}`;
}

function markJustPlaced(block: Block): void {
    const key = keyOf(block);
    const tick = system.currentTick;
    justPlaced.set(key, tick);
    system.runTimeout(() => { if (justPlaced.get(key) === tick) { justPlaced.delete(key); } }, 6);
}

function beforeOnPlayerPlace( event: BlockComponentPlayerPlaceBeforeEvent, component: CustomComponentParameters ): void {
    const slab = new SlabCombineComponent(component);
    const player = event.player;
    const clicked = throughFace(event.block, event.face, true);
    const placedItemId = event.permutationToPlace.type.id;

    if ((undefined !== player) && slab.canCombine(clicked, placedItemId)) 
    {
        const half = clicked.permutation.getAllStates()["minecraft:vertical_half"];

        if ( (half === "bottom" && event.face === Direction.Up) || (half === "top" && event.face === Direction.Down) )
        {
            event.cancel = true;
            markJustPlaced(clicked);

            system.run(() => { 
                if ( slab.convertToDouble(clicked, player) && GameMode.Creative !== player.getGameMode() ) {
                    slab.consumeOne(player);
                }
            } );
            return;
        }
    }

    markJustPlaced(event.block);
}

function onPlayerBreak(event: BlockComponentPlayerBreakEvent): void {
    // ignore creative mode players as these just delete blocks and don't drop items
    const player = event.player;
    if (player === undefined || player.getGameMode() === GameMode.Creative) {
        return;
    }

    // if double slap we need to spawn in the extra item drop as the block will oly drop one slab item
    if (true === event.brokenBlockPermutation.getAllStates()[DOUBLE_SLAB_STATE] ) 
    {
        const { x, y, z } = event.block.location;
        event.dimension.spawnItem(new ItemStack(event.brokenBlockPermutation.type.id), { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
    }
}

function onUseOn(event: ItemComponentUseOnEvent, component: CustomComponentParameters): void {
    const slab = new SlabCombineComponent(component);
    const player = event.source instanceof Player ? event.source : undefined;
    const itemId = event.itemStack.typeId;

    if (player !== undefined && slab.isCorrectItem(itemId)) 
    {
        const adjacent = throughFace(event.block, event.blockFace, false);
        let target: Block | undefined;

        if (slab.canCombine(adjacent, itemId)) 
        {
            target = adjacent;
        }
        else if (slab.canCombine(event.block, itemId)) 
        {
            const half = event.block.permutation.getAllStates()["minecraft:vertical_half"];

            if ( (half === "bottom" && event.blockFace === Direction.Up) || 
                 (half === "top"    && event.blockFace === Direction.Up) )
            {
                target = event.block;
            }
        }

        if (target === undefined) {
            return;
        }

        const targetKey = keyOf(target);
        system.runTimeout(() => {
            if (system.currentTick - (justPlaced.get(targetKey) ?? -100) <= 5) {
                return;
            }
            if ( slab.convertToDouble(target, player) && GameMode.Creative !== player.getGameMode() ) {
                slab.consumeOne(player);
            }
        }, 1);
    }
}

system.beforeEvents.startup.subscribe((init) => {
    init.blockComponentRegistry.registerCustomComponent("mkt:slab_combine", { beforeOnPlayerPlace, onPlayerBreak, });
    init.itemComponentRegistry.registerCustomComponent("mkt:slab_combine", { onUseOn, });
});
