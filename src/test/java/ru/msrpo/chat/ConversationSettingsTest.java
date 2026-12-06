package ru.msrpo.chat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import java.util.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import javax.imageio.ImageIO;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest @AutoConfigureMockMvc @ActiveProfiles("test")
class ConversationSettingsTest {
    @Autowired MockMvc mvc;
    @Autowired JsonMapper json;

    @Test void ownerAndAdminCanRenameGroupWhileMembersAndOutsidersCannot() throws Exception {
        var owner = register(); var member = register(); var admin = register(); var outsider = register();
        String id = createGroup(owner, member, admin);
        String path = "/api/v1/groups/" + id;
        mvc.perform(put(path).header("Authorization", bearer(member)).contentType("application/json").content("{\"title\":\"No\"}"))
            .andExpect(status().isForbidden());
        mvc.perform(put(path).header("Authorization", bearer(outsider)).contentType("application/json").content("{\"title\":\"No\"}"))
            .andExpect(status().isNotFound());
        mvc.perform(put(path + "/members/" + admin.path("user").path("id").asText()).header("Authorization", bearer(owner))
            .contentType("application/json").content("{\"role\":\"ADMIN\"}")).andExpect(status().isOk());
        mvc.perform(put(path).header("Authorization", bearer(admin)).contentType("application/json").content("{\"title\":\" New group \"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("title").value("New group"));
        mvc.perform(get("/api/v1/groups").header("Authorization", bearer(member))).andExpect(jsonPath("items[0].title").value("New group"));
        for (String title : List.of(" ", "x".repeat(81), "bad\0name")) mvc.perform(put(path).header("Authorization", bearer(owner))
            .contentType("application/json").content(json.writeValueAsString(Map.of("title", title)))).andExpect(status().isBadRequest());
    }
    @Test void groupAvatarIsScaledProtectedReplaceableAndDeletedWithoutLeakingToOutsiders() throws Exception {
        var owner = register(); var member = register(); var outsider = register();
        String path = "/api/v1/groups/" + createGroup(owner, member) + "/avatar";
        byte[] image = png(5000, 1000);
        mvc.perform(multipart(path).file(new MockMultipartFile("file", "large.png", "image/png", image)).header("Authorization", bearer(member)))
            .andExpect(status().isForbidden());
        var uploaded = mvc.perform(multipart(path).file(new MockMultipartFile("file", "large.png", "image/png", image)).header("Authorization", bearer(owner)))
            .andExpect(status().isOk()).andReturn();
        assertThat(json.readTree(uploaded.getResponse().getContentAsString()).path("avatarId").isTextual()).isTrue();
        mvc.perform(get(path).header("Authorization", bearer(outsider))).andExpect(status().isNotFound());
        var bytes = mvc.perform(get(path).header("Authorization", bearer(member))).andExpect(status().isOk()).andExpect(content().contentType("image/png"))
            .andReturn().getResponse().getContentAsByteArray();
        var resized = ImageIO.read(new java.io.ByteArrayInputStream(bytes)); assertThat(resized.getWidth()).isEqualTo(1024);
        mvc.perform(multipart(path).file(new MockMultipartFile("file", "bad.png", "image/png", new byte[]{1,2,3})).header("Authorization", bearer(owner)))
            .andExpect(status().isBadRequest());
        mvc.perform(delete(path).header("Authorization", bearer(owner))).andExpect(status().isOk()).andExpect(jsonPath("avatarId").isEmpty());
        mvc.perform(get(path).header("Authorization", bearer(member))).andExpect(status().isNotFound());
    }
    @Test void publicChannelSettingsAreManagedAndVisibleInSearch() throws Exception {
        var owner = register(); var visitor = register();
        String id = json.readTree(mvc.perform(post("/api/v1/channels").header("Authorization", bearer(owner)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("username", "ch_" + UUID.randomUUID().toString().replace("-", "").substring(0,20), "title", "Old"))))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asText();
        String path = "/api/v1/channels/" + id;
        mvc.perform(put(path).header("Authorization", bearer(visitor)).contentType("application/json").content("{\"title\":\"Bad\"}"))
            .andExpect(status().isForbidden());
        mvc.perform(put(path).header("Authorization", bearer(owner)).contentType("application/json").content("{\"title\":\"Searchable channel\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("title").value("Searchable channel"));
        mvc.perform(multipart(path + "/avatar").file(new MockMultipartFile("file", "p.png", "image/png", png(8,8))).header("Authorization", bearer(owner)))
            .andExpect(status().isOk());
        mvc.perform(get(path + "/avatar").header("Authorization", bearer(visitor))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/channels/search").param("q", "Searchable").header("Authorization", bearer(visitor)))
            .andExpect(status().isOk()).andExpect(jsonPath("items[0].avatarId").isString());
    }
    @Test void voiceMessagesCanOnlyBeDeletedWhileFileCaptionsRemainEditable() throws Exception {
        var owner = register(); var peer = register();
        String conversation = json.readTree(mvc.perform(post("/api/v1/conversations").header("Authorization", bearer(owner)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("userId", peer.path("user").path("id").asText())))).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString()).path("id").asText();
        String path = "/api/v1/conversations/" + conversation + "/messages";
        var sent = mvc.perform(multipart(path).file(new MockMultipartFile("files", "voice-123.weba", "audio/webm", new byte[]{1,2,3}))
            .header("Authorization", bearer(owner))).andExpect(status().isCreated()).andReturn();
        long id = json.readTree(sent.getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(put(path + "/" + id).header("Authorization", bearer(owner)).contentType("application/json").content("{\"text\":\"caption\"}"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("detail").value("Голосовое сообщение нельзя редактировать"));
        mvc.perform(delete(path + "/" + id).header("Authorization", bearer(owner))).andExpect(status().isOk());
    }
    JsonNode register() throws Exception {
        return json.readTree(mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(json.writeValueAsString(Map.of(
            "username", "set_" + UUID.randomUUID().toString().replace("-", "").substring(0,20), "displayName", "Test", "password", "password123"))))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
    }
    String createGroup(JsonNode owner, JsonNode... members) throws Exception {
        return json.readTree(mvc.perform(post("/api/v1/groups").header("Authorization", bearer(owner)).contentType("application/json").content(json.writeValueAsString(Map.of(
            "title", "Group", "memberIds", Arrays.stream(members).map(member -> member.path("user").path("id").asText()).toList()))))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asText();
    }
    static String bearer(JsonNode auth) { return "Bearer " + auth.path("accessToken").asText(); }
    static byte[] png(int width, int height) throws Exception { var output = new ByteArrayOutputStream(); ImageIO.write(new BufferedImage(width,height,BufferedImage.TYPE_INT_RGB), "png", output); return output.toByteArray(); }
}
