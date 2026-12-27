package hamrah

import java.io.File
import org.junit.Assert.*
import org.junit.Test

class NoticeTest {
    private fun notice(name: String) = File("src/main/assets/licenses/$name").readText()

    /** A new speech library links other versions, so its notices have to be reviewed again. */
    @Test fun theSpeechNoticesBelongToTheShippedLibrary() {
        val version = Regex("""sherpa-onnx-static-link-onnxruntime:([0-9.]+)@aar""").find(File("build.gradle").readText())!!.groupValues[1]
        val speech = notice("speech.txt")
        assertTrue("sherpa-onnx $version (" in speech)
        for (part in listOf("kaldi-native-fbank", "kaldi-native-io", "kaldi-hmm-gmm", "kaldi-decoder", "kaldifst",
            "simple-sentencepiece", "OpenFst", "Eigen", "libc++")) assertTrue(part, part in speech)
        // These licenses ask for their full text and copyright line.
        for (owner in listOf("Copyright (c) Microsoft Corporation", "Susumu Yata", "Mark Borgerding", "Daniel Müllner",
            "Public Software Group", "Unicode, Inc.", "Niels Lohmann", "Copyright 2005-2026 Google LLC")) assertTrue(owner, owner in speech)
        val runtime = notice("onnxruntime.txt")
        for (part in listOf("abseil-cpp", "Eigen", "Mozilla Public License", "google/flatbuffers", "google/re2", "google/XNNPACK",
            "KleidiAI", "protocolbuffers/protobuf", "pytorch/cpuinfo", "SafeInt")) assertTrue(part, part in runtime)
    }
}
