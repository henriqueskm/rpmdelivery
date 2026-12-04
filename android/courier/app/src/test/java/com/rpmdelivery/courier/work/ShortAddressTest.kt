package com.rpmdelivery.courier.work

import org.junit.Assert.assertEquals
import org.junit.Test

/** The address read at a glance: street and number, no country, CEP or the store's own city. */
class ShortAddressTest {
    private val store = "Rua Comendador Franco, 100, Centro, Itatiba - SP, 13250-000, Brasil"

    @Test fun mapboxStyleDropsCityCepAndCountry() {
        assertEquals("Rua Jovino Antônio Santana 480",
            shortAddress("Rua Jovino Antônio Santana 480, Itatiba - São Paulo, 13254-270, Brasil", "Parque São Francisco", store))
    }

    @Test fun googleStyleDropsTheBairroGluedToTheNumber() {
        assertEquals("R. Jovino Antônio Santana, 480",
            shortAddress("R. Jovino Antônio Santana, 480 - Parque São Francisco, Itatiba - SP, 13254-270, Brasil", "Parque São Francisco", store))
    }

    @Test fun anotherCityStays() {
        assertEquals("Rua das Flores, 10, Morungaba - SP",
            shortAddress("Rua das Flores, 10, Morungaba - SP, 13260-000, Brasil", null, store))
    }

    @Test fun withoutTheStoreAddressTheCityStays() {
        assertEquals("Rua das Flores, 10, Itatiba - SP", shortAddress("Rua das Flores, 10, Itatiba - SP, Brasil", null, null))
    }

    @Test fun complementsTypedInTheAddressStay() {
        assertEquals("Rua das Flores e das Acácias, 125, bloco dos fundos, acesso pelo portão lateral",
            shortAddress("Rua das Flores e das Acácias, 125, bloco dos fundos, acesso pelo portão lateral", "Centro", store))
        assertEquals("Rua das Flores, 125", shortAddress("Rua das Flores, 125", "Vila Mariana", store))
    }

    @Test fun aBairroThatIsNotTheStopsStays() {
        assertEquals("Rua A, 5 - Jardim B", shortAddress("Rua A, 5 - Jardim B, Brasil", "Centro", store))
    }
}
