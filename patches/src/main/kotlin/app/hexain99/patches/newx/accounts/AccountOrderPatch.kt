package app.hexain99.patches.newx.accounts

import app.hexain99.patches.newx.misc.extension.extensionPatch
import app.hexain99.patches.newx.shared.Constants.CATEGORY_NEW_X
import app.hexain99.patches.newx.shared.Constants.COMPATIBILITY_NEW_X
import app.hexain99.patches.newx.shared.Constants.EXTENSION_PACKAGE
import app.morphe.patcher.Fingerprint
import app.morphe.patcher.extensions.InstructionExtensions.addInstructionsWithLabels
import app.morphe.patcher.extensions.InstructionExtensions.getInstruction
import app.morphe.patcher.extensions.InstructionExtensions.instructions
import app.morphe.patcher.extensions.InstructionExtensions.replaceInstruction
import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.bytecodePatch
import app.morphe.patcher.util.smali.ExternalLabel
import com.android.tools.smali.dexlib2.AccessFlags
import com.android.tools.smali.dexlib2.Opcode
import com.android.tools.smali.dexlib2.iface.ClassDef
import com.android.tools.smali.dexlib2.iface.Method
import com.android.tools.smali.dexlib2.iface.instruction.FiveRegisterInstruction
import com.android.tools.smali.dexlib2.iface.instruction.ReferenceInstruction
import com.android.tools.smali.dexlib2.iface.instruction.RegisterRangeInstruction
import com.android.tools.smali.dexlib2.iface.reference.MethodReference
import com.android.tools.smali.dexlib2.iface.reference.TypeReference

private const val EXTENSION_CLASS = "$EXTENSION_PACKAGE/AccountOrderPatch;"

/** `AppAccount.toString()`: the account list that `SystemAccountsStorageImpl` returns holds this type. */
internal object AppAccountToStringFingerprint : Fingerprint(
    name = "toString",
    returnType = "Ljava/lang/String;",
    strings = listOf("AppAccount(userData=", ", systemAccount="),
)

/** `com.x.account.selection.api.Account.toString()`: the item type every switcher UI renders. */
internal object SelectionAccountToStringFingerprint : Fingerprint(
    name = "toString",
    returnType = "Ljava/lang/String;",
    strings = listOf("Account(user=", ", isActive="),
)

/** `AccountSelectionComponent.onAccountClicked(Account)`, which switches to the tapped account. */
internal object OnAccountClickedFingerprint : Fingerprint(
    accessFlags = listOf(AccessFlags.PUBLIC, AccessFlags.FINAL),
    returnType = "V",
    parameters = listOf("L"),
    strings = listOf("account_switcher", "personal_user"),
)

@Suppress("unused")
val accountOrderPatch = bytecodePatch(
    name = "NewX: Custom account order",
    description = "Lets you reorder your logged-in accounts in the account switcher, the side menu, " +
        "and the post composer's account picker. Tap the current account in the account switcher to change the order.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_NEW_X)
    category(CATEGORY_NEW_X)

    dependsOn(extensionPatch)

    execute {
        // Every switcher reads one StateFlow that NewX sorts by numeric user id three times:
        // in SystemAccountsStorageImpl (AppAccount), and twice in the selection repository
        // (AppAccount on load, selection Account after profile hydration). Each comparator boxes
        // both ids and calls Long.compareTo; replacing that call with the extension's rank
        // comparison keeps all three in the same custom order.
        val accountTypes = setOf(
            AppAccountToStringFingerprint.classDef.type,
            SelectionAccountToStringFingerprint.classDef.type,
        )

        val sites = mutableListOf<Pair<ClassDef, Method>>()
        classDefForEach { classDef ->
            if ("Ljava/util/Comparator;" !in classDef.interfaces) return@classDefForEach
            classDef.methods.filter { it.isCompare() }.forEach { method ->
                if (method.longCompareToIndices(accountTypes).isNotEmpty()) sites += classDef to method
            }
        }

        var replaced = 0
        sites.forEach { (classDef, original) ->
            val method = mutableClassDefBy(classDef).methods.first {
                it.name == original.name && it.parameterTypes == original.parameterTypes
            }
            method.longCompareToIndices(accountTypes).forEach { index ->
                val registers = when (val call = method.getInstruction(index)) {
                    is FiveRegisterInstruction -> "{ v${call.registerC}, v${call.registerD} }"
                    is RegisterRangeInstruction -> "{ v${call.startRegister} .. v${call.startRegister + 1} }"
                    else -> throw PatchException("Unexpected Long.compareTo call in ${classDef.type}")
                }
                val opcode = if (registers.contains("..")) "invoke-static/range" else "invoke-static"
                method.replaceInstruction(
                    index,
                    "$opcode $registers, $EXTENSION_CLASS->compareUserIds(Ljava/lang/Long;Ljava/lang/Object;)I",
                )
                replaced++
            }
        }
        if (replaced != 3) {
            throw PatchException("Expected 3 account id comparisons, found $replaced")
        }

        // Tapping the account you are already on only re-selects it; open the reorder dialog instead.
        OnAccountClickedFingerprint.method.apply {
            val accountType = parameterTypes.first().toString()
            if (accountType !in accountTypes) {
                throw PatchException("onAccountClicked takes $accountType, not the selection Account")
            }
            val isActiveField = classDefBy(accountType).fields.single { it.type == "Z" && !AccessFlags.STATIC.isSet(it.accessFlags) }
            // p1 is above v15 in this method (12.43.0: v17), and iget-boolean only reaches v0-v15,
            // so copy it to v0 first. The original code overwrites v0 before reading it.
            addInstructionsWithLabels(
                0,
                """
                    move-object/from16 v0, p1
                    iget-boolean v0, v0, $accountType->${isActiveField.name}:Z
                    if-eqz v0, :switch
                    invoke-static {}, $EXTENSION_CLASS->showReorderDialog()V
                    return-void
                """,
                ExternalLabel("switch", getInstruction(0)),
            )
        }
    }
}

private fun Method.isCompare() =
    name == "compare" && returnType == "I" &&
        parameterTypes.map { it.toString() } == listOf("Ljava/lang/Object;", "Ljava/lang/Object;")

/**
 * Indices of `Long.compareTo(Object)` calls whose nearest preceding check-cast is one of
 * [accountTypes]. Other comparators also compare `UserIdentifier` ids (sports, elections),
 * but they cast to other types.
 */
private fun Method.longCompareToIndices(accountTypes: Set<String>): List<Int> {
    val instructions = implementation?.instructions?.toList() ?: return emptyList()
    return instructions.indices.filter { index ->
        val call = instructions[index]
        if (call.opcode != Opcode.INVOKE_VIRTUAL && call.opcode != Opcode.INVOKE_VIRTUAL_RANGE) return@filter false
        val reference = (call as ReferenceInstruction).reference as MethodReference
        if (reference.definingClass != "Ljava/lang/Long;" || reference.name != "compareTo" ||
            reference.parameterTypes.map { it.toString() } != listOf("Ljava/lang/Object;")
        ) {
            return@filter false
        }
        val cast = (index - 1 downTo 0).map { instructions[it] }.firstOrNull { it.opcode == Opcode.CHECK_CAST }
            ?: return@filter false
        ((cast as ReferenceInstruction).reference as TypeReference).type in accountTypes
    }
}
