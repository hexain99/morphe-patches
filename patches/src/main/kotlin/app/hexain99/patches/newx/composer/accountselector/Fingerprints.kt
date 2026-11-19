package app.hexain99.patches.newx.composer.accountselector

import app.morphe.patcher.Fingerprint
import app.morphe.patcher.InstructionLocation.MatchAfterImmediately
import app.morphe.patcher.InstructionLocation.MatchAfterWithin
import app.morphe.patcher.fieldAccess
import app.morphe.patcher.methodCall
import app.morphe.patcher.opcode
import com.android.tools.smali.dexlib2.Opcode

/**
 * The app-wide account store (`com.x.account.selection.h` in 12.43.0), whose account list feeds
 * both the drawer account switcher and the composer's "Accounts" dialog. It is the only class of
 * `com.x.account.selection` (not its `api` subpackage) that the composer's selector code takes.
 */
private val accountStoreTypeRegex = Regex("Lcom/x/account/selection/[^/]+;")

/**
 * Constructor of the composer's account selector component (`com.x.composer.accountselector.c`
 * in 12.43.0), the only constructor in its package that takes the account store.
 * It seeds its state from the store and then only collects it; it never loads the store.
 */
internal object ComposerAccountSelectorConstructorFingerprint : Fingerprint(
    name = "<init>",
    returnType = "V",
    custom = { method, classDef ->
        classDef.type.startsWith("Lcom/x/composer/accountselector/") &&
            method.parameterTypes.any { accountStoreTypeRegex.matches(it) }
    },
)

/** The account store type, read from the selector constructor's parameters. */
internal val accountStoreType: String
    get() = ComposerAccountSelectorConstructorFingerprint.originalMethod.parameterTypes
        .single { accountStoreTypeRegex.matches(it) }.toString()

/**
 * The app's own "reload accounts" code, which the drawer account switcher runs when it is created
 * (`ai.x.grok.manageprojects.i` case 1 in 12.43.0) and the home shell runs once (`com.x.composer.b8`):
 *
 * ```
 * iget-object  job, store, store->loaderJob     # 0
 * if-eqz       job, :launch                     # 1
 * invoke-*     {job, null}, cancel(CancellationException)  # 2
 * :launch
 * iget-object  scope, store, store->scope       # 3
 * new-instance loader, <SuspendLambda>
 * const/16     case, <loader case>
 * invoke-direct {loader, store, null, case}, <SuspendLambda>-><init>(Object, Continuation, B)  # 4
 * invoke-static {scope, null, null, loader, mask}, launch$default(...)Job  # 5
 * move-result-object job                        # 6
 * iput-object  job, store, store->loaderJob     # 7
 * ```
 */
internal object AccountStoreReloadFingerprint : Fingerprint(
    filters = listOf(
        fieldAccess(definingClass = { accountStoreType }, opcode = Opcode.IGET_OBJECT),
        opcode(Opcode.IF_EQZ, MatchAfterImmediately()),
        methodCall(
            parameters = listOf("Ljava/util/concurrent/CancellationException;"),
            returnType = "V",
            location = MatchAfterImmediately(),
        ),
        fieldAccess(definingClass = { accountStoreType }, opcode = Opcode.IGET_OBJECT, location = MatchAfterImmediately()),
        methodCall(
            name = "<init>",
            parameters = listOf("Ljava/lang/Object;", "Lkotlin/coroutines/Continuation;", "B"),
            location = MatchAfterWithin(2),
        ),
        methodCall(opcode = Opcode.INVOKE_STATIC, location = MatchAfterImmediately()),
        opcode(Opcode.MOVE_RESULT_OBJECT, MatchAfterImmediately()),
        fieldAccess(definingClass = { accountStoreType }, opcode = Opcode.IPUT_OBJECT, location = MatchAfterImmediately()),
    ),
)
