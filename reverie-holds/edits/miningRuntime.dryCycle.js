
  if (transferredQuantity <= 0 && miningResult.wastedQuantity <= 0) {
    // Reverie edit (reverie-holds): the hold has room for a unit and the rock
    // has ore (both checked above), so a zero here is only the random rounding
    // of a cycle worth less than one unit (a weak laser on a bulky ore, or the
    // last sliver of hold space). The base game stopped the laser and called
    // the hold full. This is a cycle that brought nothing in, and the laser
    // keeps running.
    return {
      success: true,
      data: {
        targetID,
        yieldTypeID: mineableState.yieldTypeID,
        transferredQuantity: 0,
        normalQuantity: 0,
        criticalHitQuantity: 0,
        wastedQuantity: 0,
        efficiency,
        partialCycle: options.partialCycle === true,
        dryCycle: true,
        stopReason: null,
        depleted: false,
        nextCycleRuntimeAttrs: {
          capNeed: snapshot.capNeed,
          durationMs: snapshot.durationMs,
          durationAttributeID: snapshot.durationAttributeID,
        },
      },
    };
  }

