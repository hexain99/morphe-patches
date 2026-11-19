package app.hexain99.patches.newx.composer.accountselector

import app.hexain99.patches.newx.shared.Constants.CATEGORY_NEW_X
import app.hexain99.patches.newx.shared.Constants.COMPATIBILITY_NEW_X
import app.morphe.patcher.Match
import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.extensions.InstructionExtensions.addInstructionsWithLabels
import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.patch
import app.morphe.patcher.util.proxy.mutableTypes.MutableMethod.Companion.toMutable
import com.android.tools.smali.dexlib2.AccessFlags
import com.android.tools.smali.dexlib2.builder.MutableMethodImplementation
import com.android.tools.smali.dexlib2.iface.instruction.FiveRegisterInstruction
import com.android.tools.smali.dexlib2.iface.instruction.NarrowLiteralInstruction
import com.android.tools.smali.dexlib2.iface.instruction.OneRegisterInstruction
import com.android.tools.smali.dexlib2.immutable.ImmutableMethod
import com.android.tools.smali.dexlib2.immutable.ImmutableMethodParameter

private const val RELOAD_ACCOUNTS_METHOD = "hexain99_reloadAccounts"

/**
 * The composer's "Accounts" dialog only reads the app-wide account store, which starts empty and is
 * loaded from the system AccountManager only when the home shell or the drawer account switcher is
 * created. A cold start straight into a post (an x.com link or a notification) creates neither, so
 * the dialog opens with no accounts and no buttons.
 *
 * This makes the composer's account selector run the same reload the drawer switcher runs when it
 * is created: cancel the store's loader job if there is one, then launch the loader again.
 * The loader merges into the store and never removes accounts, so reloading an already loaded
 * store is harmless.
 */
@Suppress("unused")
val fixComposerAccountsDialogPatch = patch(
    name = "NewX: Fix composer account switcher",
    description = "Fixes the composer's account switcher opening empty when the app was opened " +
        "straight into a post from a link or notification.",
) {
    compatibleWith(COMPATIBILITY_NEW_X)
    category(CATEGORY_NEW_X)

    execute {
        val storeType = accountStoreType

        // The app has two copies of the reload (drawer switcher and home shell). Rebuild it from each,
        // so this patch hard-codes no obfuscated names, and require that they agree.
        val reloadSmali = AccountStoreReloadFingerprint.matchAll()
            .map { reloadSmali(it) }
            .distinct()
            .singleOrNull()
            ?: throw PatchException("The app's account reload sites disagree")

        val selectorConstructor = ComposerAccountSelectorConstructorFingerprint.method
        val selectorClass = ComposerAccountSelectorConstructorFingerprint.classDef

        // static void hexain99_reloadAccounts(Store store): same steps as the drawer switcher's reload.
        selectorClass.methods.add(
            ImmutableMethod(
                selectorClass.type,
                RELOAD_ACCOUNTS_METHOD,
                listOf(ImmutableMethodParameter(storeType, null, null)),
                "V",
                AccessFlags.PRIVATE.value or AccessFlags.STATIC.value,
                null,
                null,
                MutableMethodImplementation(5),
            ).toMutable().apply {
                addInstructionsWithLabels(0, reloadSmali)
            },
        )

        // Reload at the start of the selector's constructor, while its parameters are still intact.
        // The selector collects the store, so accounts that load later still reach the dialog.
        val storeRegister = selectorConstructor.parameterTypes.indexOfFirst { it == storeType } + 1
        selectorConstructor.addInstruction(
            0,
            "invoke-static/range { p$storeRegister .. p$storeRegister }, " +
                "${selectorClass.type}->$RELOAD_ACCOUNTS_METHOD($storeType)V",
        )
    }
}

/**
 * Body of `static void reloadAccounts(Store store)`, rebuilt from one copy of the app's reload code
 * matched by [AccountStoreReloadFingerprint]: cancel the store's loader job if there is one, then
 * launch the loader into the store's scope and keep its job.
 */
private fun reloadSmali(match: Match): String {
    val matches = match.instructionMatches
    val loaderJob = matches[0].fieldReference!!
    val cancelOpcode = matches[2].instruction.opcode.name.lowercase().replace('_', '-')
    val cancel = matches[2].methodReference!!
    val scope = matches[3].fieldReference!!
    val loaderConstructor = matches[4].methodReference!!
    val launch = matches[5].methodReference!!

    if (matches[7].fieldReference != loaderJob) {
        throw PatchException("Account reload stores its job in ${matches[7].fieldReference}, expected $loaderJob")
    }
    // launch$default(scope, context, start, block, defaultsMask): mask 3 keeps the default context and start.
    if (launch.parameterTypes.size != 5 || launch.parameterTypes.last() != "I") {
        throw PatchException("Unexpected coroutine launch method: $launch")
    }
    // The loader is a shared suspend lambda class; its third constructor argument selects the store
    // loader. R8 may hoist that constant to the start of the method, so find the nearest write before.
    val loaderCaseRegister = matches[4].getInstruction<FiveRegisterInstruction>().registerF
    val loaderCase = match.originalMethod.implementation!!.instructions
        .take(matches[4].index)
        .lastOrNull { it.opcode.setsRegister() && (it as OneRegisterInstruction).registerA == loaderCaseRegister }
        .let { it as? NarrowLiteralInstruction }
        ?.narrowLiteral
        ?: throw PatchException("Account loader case not found in ${match.originalMethod}")

    return """
        const/4 v1, 0x0
        iget-object v0, p0, $loaderJob
        if-eqz v0, :launch
        $cancelOpcode { v0, v1 }, $cancel
        :launch
        iget-object v0, p0, $scope
        new-instance v2, ${loaderConstructor.definingClass}
        const/16 v3, $loaderCase
        invoke-direct { v2, p0, v1, v3 }, $loaderConstructor
        const/4 v3, 0x3
        invoke-static { v0, v1, v1, v2, v3 }, $launch
        move-result-object v0
        iput-object v0, p0, $loaderJob
        return-void
    """
}
