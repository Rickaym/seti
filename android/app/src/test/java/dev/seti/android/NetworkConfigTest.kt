package dev.seti.android

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Test

class NetworkConfigTest {
    private val config = File("src/main/res/xml/network_security_config.xml").readText()

    @Test
    fun releaseTrustsOnlyTheSystemCertificates() {
        assertFalse(config.contains("trust-anchors"))
        assertFalse(config.contains("debug-overrides"))
        assertFalse(config.contains("seti_debug_ca"))
    }

    @Test
    fun releaseAllowsCleartextOnlyForLocalHosts() {
        assertFalse(Regex("""<base-config cleartextTrafficPermitted="true"""").containsMatchIn(config))
    }
}
