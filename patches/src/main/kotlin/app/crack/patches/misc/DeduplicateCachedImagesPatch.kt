package app.crack.patches.misc

import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.Fingerprint
import app.morphe.patcher.extensions.InstructionExtensions.addInstructions
import app.morphe.patcher.extensions.InstructionExtensions.getInstruction
import app.morphe.patcher.extensions.InstructionExtensions.instructions
import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.classDefBy
import app.morphe.patcher.patch.patch
import com.android.tools.smali.dexlib2.Opcode
import com.android.tools.smali.dexlib2.iface.instruction.OneRegisterInstruction

private const val IMAGE_DEDUPLICATION_EXTENSION_CLASS = "Lapp/crack/extension/ImageDeduplication;"

/** Builds the disk cache that [ImageDiskCacheFingerprint] sets the size of, matched whatever that size is now. */
internal object BuildImageDiskCacheFingerprint : Fingerprint(
    parameters = listOf("Landroid/content/Context;"),
    strings = listOf("wrtn_image"),
)

/** Passes the disk cache of Crack's image loader through the extension's `ImageDeduplication`. */
@Suppress("unused")
val deduplicateCachedImagesPatch = patch(
    name = "Deduplicate cached images",
    description = "Stores identical images once in Crack's image cache, even when they come from different addresses.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        BuildImageDiskCacheFingerprint.method.apply {
            val extensionType = classDefBy(IMAGE_DEDUPLICATION_EXTENSION_CLASS).methods
                .single { it.name == "deduplicate" }.returnType
            if (extensionType != returnType) {
                throw PatchException("Coil's DiskCache is $returnType, but extensions/coil-mapping.txt has $extensionType")
            }
            val index = instructions.indexOfLast { it.opcode == Opcode.RETURN_OBJECT }
            val register = getInstruction<OneRegisterInstruction>(index).registerA
            addInstructions(
                index,
                """
                    invoke-static { v$register }, $IMAGE_DEDUPLICATION_EXTENSION_CLASS->deduplicate($returnType)$returnType
                    move-result-object v$register
                """,
            )
        }
    }
}
