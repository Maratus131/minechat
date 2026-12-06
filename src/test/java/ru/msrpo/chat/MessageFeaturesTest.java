package ru.msrpo.chat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ru.msrpo.chat.realtime.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest @AutoConfigureMockMvc @ActiveProfiles("test")
class MessageFeaturesTest {
    @Autowired MockMvc mvc;
    @Autowired JsonMapper json;
    @Autowired JdbcTemplate db;
    @MockitoSpyBean EventService events;

    @Test void repliesStayInTheConversationAndReflectEditedOrDeletedOriginals() throws Exception {
        var alice = account("Alice"); var bob = account("Bob"); var eve = account("Eve");
        String chat = dialog(alice,bob), other = dialog(alice,eve);
        var original = upload(alice,chat,"original","photo.png",null); long originalId = original.path("id").asLong();
        var reply = send(bob,chat,Map.of("text","reply", "replyToId",originalId)); long replyId = reply.path("id").asLong();
        assertThat(reply.path("replyTo").path("id").asLong()).isEqualTo(originalId);
        assertThat(reply.path("replyTo").path("hasAttachments").asBoolean()).isTrue();
        assertThat(reply.path("replyTo").path("revision").asLong()).isZero();
        mvc.perform(post(base(other)).header("Authorization",bearer(alice)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("text","invalid", "replyToId",originalId)))).andExpect(status().isNotFound());
        mvc.perform(get(base(chat)+"/"+replyId).header("Authorization",bearer(eve))).andExpect(status().isNotFound());
        edit(alice,chat,originalId,"changed");
        var current = getMessage(bob,chat,replyId).path("replyTo");
        assertThat(current.path("text").asText()).isEqualTo("changed"); assertThat(current.path("revision").asLong()).isEqualTo(1);
        var multipartReply = upload(bob,chat,"file reply","file.txt",originalId);
        assertThat(multipartReply.path("replyTo").path("id").asLong()).isEqualTo(originalId);
        deleteMessage(alice,chat,originalId);
        var tombstone = getMessage(bob,chat,replyId).path("replyTo");
        assertThat(tombstone.path("deleted").asBoolean()).isTrue(); assertThat(tombstone.path("text").asText()).isEmpty();
        assertThat(tombstone.path("hasAttachments").asBoolean()).isFalse(); assertThat(tombstone.path("revision").asLong()).isEqualTo(2);
        mvc.perform(post(base(chat)).header("Authorization",bearer(bob)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("text","invalid", "replyToId",originalId)))).andExpect(status().isConflict());
    }
    @Test void forwardingCopiesFilesWithoutPrivateSourceLinksAndSurvivesDeletion() throws Exception {
        var alice=account("Alice"); var bob=account("Bob"); var carol=account("Carol"); var eve=account("Eve");
        String source=dialog(alice,bob), target=dialog(bob,carol), forbidden=dialog(eve,carol);
        var parent=send(alice,source,Map.of("text","parent"));
        var original=upload(alice,source,"caption","photo.png",parent.path("id").asLong());
        long id=original.path("id").asLong(); String originalFile=original.path("attachments").get(0).path("id").asText();
        var copy=forward(bob,target,source,id); String file=copy.path("attachments").get(0).path("id").asText();
        assertThat(file).isNotEqualTo(originalFile); assertThat(copy.path("sender").path("id").asText()).isEqualTo(userId(bob));
        assertThat(copy.path("forwardedFrom").asText()).isEqualTo("Alice"); assertThat(copy.path("replyTo").isNull()).isTrue();
        assertThat(copy.path("revision").asLong()).isZero(); assertThat(copy.toString()).doesNotContain(source,originalFile);
        mvc.perform(post(base(target)+"/forward").header("Authorization",bearer(carol)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("sourceConversationId",source,"messageId",id)))).andExpect(status().isNotFound());
        mvc.perform(post(base(forbidden)+"/forward").header("Authorization",bearer(bob)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("sourceConversationId",source,"messageId",id)))).andExpect(status().isNotFound());
        deleteMessage(alice,source,id);
        mvc.perform(get("/api/v1/attachments/"+file).header("Authorization",bearer(carol))).andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1,2,3,4}));
        mvc.perform(post(base(target)+"/forward").header("Authorization",bearer(bob)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("sourceConversationId",source,"messageId",id)))).andExpect(status().isConflict());
        var again=forward(carol,target,target,copy.path("id").asLong()); assertThat(again.path("forwardedFrom").asText()).isEqualTo("Alice");
        var voice=upload(alice,source,"","voice-1.weba",null); var forwardedVoice=forward(bob,target,source,voice.path("id").asLong());
        mvc.perform(put(base(target)+"/"+forwardedVoice.path("id").asLong()).header("Authorization",bearer(bob)).contentType("application/json")
            .content("{\"text\":\"invalid\"}")).andExpect(status().isBadRequest());
    }
    @Test void pinsAreOrderedIdempotentAndUnpinnedByDeletionWithoutFakeEdits() throws Exception {
        var alice=account("Alice"); var bob=account("Bob"); String chat=dialog(alice,bob);
        long first=send(alice,chat,Map.of("text","first")).path("id").asLong(), second=send(bob,chat,Map.of("text","second")).path("id").asLong();
        clearInvocations(events);
        var pinned=pin(bob,chat,first,true,200); assertThat(pinned.path("pinned").asBoolean()).isTrue();
        assertThat(pinned.path("editedAt").isNull()).isTrue(); assertThat(pinned.path("revision").asLong()).isEqualTo(1);
        pin(alice,chat,second,true,200); var duplicate=pin(alice,chat,second,true,200); assertThat(duplicate.path("revision").asLong()).isEqualTo(1);
        var page=json.readTree(mvc.perform(get("/api/v1/conversations/"+chat+"/pins").param("limit","1").header("Authorization",bearer(alice)))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(page.path("items").get(0).path("id").asLong()).isEqualTo(second); assertThat(page.path("hasMore").asBoolean()).isTrue();
        assertThat(pin(alice,chat,first,false,200).path("revision").asLong()).isEqualTo(2);
        deleteMessage(bob,chat,second);
        mvc.perform(get("/api/v1/conversations/"+chat+"/pins").header("Authorization",bearer(alice))).andExpect(jsonPath("items.length()").value(0));
        verify(events,times(4)).pinsChanged(any()); verify(events,never()).messageUpdated(any());
        var capture=org.mockito.ArgumentCaptor.forClass(ConversationPinsChanged.class); verify(events,times(4)).pinsChanged(capture.capture());
        assertThat(capture.getValue().recipients()).containsExactlyInAnyOrder(UUID.fromString(userId(alice)),UUID.fromString(userId(bob)));
        pin(alice,chat,second,true,409);
    }
    @Test void groupAndChannelPinsRequireAdministratorsAndForwardRespectsReaderRights() throws Exception {
        var owner=account("Owner"); var admin=account("Admin"); var member=account("Member");
        String group=group(owner,List.of(admin,member));
        mvc.perform(put("/api/v1/groups/"+group+"/members/"+userId(admin)).header("Authorization",bearer(owner)).contentType("application/json").content("{\"role\":\"ADMIN\"}")).andExpect(status().isOk());
        long id=send(owner,group,Map.of("text","post")).path("id").asLong();
        pin(member,group,id,true,403); pin(admin,group,id,true,200);
        mvc.perform(put("/api/v1/groups/"+group+"/members/"+userId(member)).header("Authorization",bearer(owner)).contentType("application/json").content("{\"role\":\"READER\"}")).andExpect(status().isOk());
        String personal=dialog(member,owner); forward(member,personal,group,id);
        mvc.perform(post(base(group)+"/forward").header("Authorization",bearer(member)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("sourceConversationId",group,"messageId",id)))).andExpect(status().isForbidden());
        String channel=channel(owner); long post=send(owner,channel,Map.of("text","public post")).path("id").asLong();
        pin(member,channel,post,true,403); pin(owner,channel,post,true,200);
        mvc.perform(get("/api/v1/conversations/"+channel+"/pins").header("Authorization",bearer(member))).andExpect(status().isOk()).andExpect(jsonPath("items[0].id").value(post));
        assertThat(forward(member,personal,channel,post).path("forwardedFrom").asText()).isEqualTo("Public channel");
    }
    @Test void readMarkersAreMonotonicPrivatePersistentAndBroadcastOnlyWhenAdvanced() throws Exception {
        var alice=account("Alice"); var bob=account("Bob"); var eve=account("Eve"); String chat=dialog(alice,bob), other=dialog(alice,eve);
        long first=send(alice,chat,Map.of("text","one")).path("id").asLong(), second=send(bob,chat,Map.of("text","two")).path("id").asLong();
        long foreign=send(alice,other,Map.of("text","foreign")).path("id").asLong(); deleteMessage(bob,chat,second);
        String path="/api/v1/conversations/"+chat+"/read-state";
        mvc.perform(get(path).header("Authorization",bearer(alice))).andExpect(jsonPath("ownLastReadId").value(0)).andExpect(jsonPath("peerLastReadId").value(0));
        clearInvocations(events);
        markRead(alice,chat,second,200).path("ownLastReadId");
        assertThat(markRead(alice,chat,first,200).path("ownLastReadId").asLong()).isEqualTo(second);
        assertThat(markRead(alice,chat,second,200).path("ownLastReadId").asLong()).isEqualTo(second);
        assertThat(markRead(alice,chat,0,200).path("ownLastReadId").asLong()).isEqualTo(second);
        verify(events,times(1)).conversationRead(any());
        mvc.perform(get(path).header("Authorization",bearer(bob))).andExpect(jsonPath("peerLastReadId").value(second));
        markRead(bob,chat,first,200); verify(events,times(2)).conversationRead(any());
        markRead(alice,chat,foreign,400); markRead(alice,chat,Long.MAX_VALUE,400); markRead(eve,chat,first,404);
        String group=group(alice,List.of(bob)); markRead(bob,group,0,400);
        mvc.perform(get("/api/v1/conversations/"+group+"/read-state").header("Authorization",bearer(bob))).andExpect(status().isBadRequest());
        Long persisted=db.queryForObject("select case when first_user_id=? then first_read_message_id else second_read_message_id end from conversations where id=?",Long.class,UUID.fromString(userId(alice)),UUID.fromString(chat));
        assertThat(persisted).isEqualTo(second);
    }
    @Test void oppositeForwardsCompleteWithoutDeadlock() throws Exception {
        var alice=account("Alice"); var bob=account("Bob"); var carol=account("Carol");
        String a=dialog(alice,bob), b=dialog(alice,carol); long first=send(alice,a,Map.of("text","a")).path("id").asLong(), second=send(alice,b,Map.of("text","b")).path("id").asLong();
        var pool=Executors.newFixedThreadPool(2); var ready=new CountDownLatch(1);
        try {
            var one=pool.submit(() -> {ready.await(); return forward(alice,b,a,first);});
            var two=pool.submit(() -> {ready.await(); return forward(alice,a,b,second);}); ready.countDown();
            assertThat(one.get(10,TimeUnit.SECONDS).path("conversationId").asText()).isEqualTo(b);
            var incoming=two.get(10,TimeUnit.SECONDS); assertThat(incoming.path("conversationId").asText()).isEqualTo(a);
            long newer=incoming.path("id").asLong(); var start=new CountDownLatch(1);
            var olderRead=pool.submit(() -> {start.await(); return markRead(alice,a,first,200);});
            var newerRead=pool.submit(() -> {start.await(); return markRead(alice,a,newer,200);}); start.countDown();
            olderRead.get(10,TimeUnit.SECONDS); newerRead.get(10,TimeUnit.SECONDS);
            mvc.perform(get("/api/v1/conversations/"+a+"/read-state").header("Authorization",bearer(alice)))
                .andExpect(jsonPath("ownLastReadId").value(newer));
        } finally {pool.shutdownNow();}
    }
    JsonNode account(String name) throws Exception {return json.readTree(mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(json.writeValueAsString(Map.of("username","f"+UUID.randomUUID().toString().replace("-","").substring(0,20),"displayName",name,"password","password123")))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());}
    String dialog(JsonNode a,JsonNode b) throws Exception {return json.readTree(mvc.perform(post("/api/v1/conversations").header("Authorization",bearer(a)).contentType("application/json").content(json.writeValueAsString(Map.of("userId",userId(b))))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("id").asText();}
    String group(JsonNode owner,List<JsonNode> members) throws Exception {return json.readTree(mvc.perform(post("/api/v1/groups").header("Authorization",bearer(owner)).contentType("application/json").content(json.writeValueAsString(Map.of("title","Group","memberIds",members.stream().map(MessageFeaturesTest::userId).toList())))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asText();}
    String channel(JsonNode owner) throws Exception {return json.readTree(mvc.perform(post("/api/v1/channels").header("Authorization",bearer(owner)).contentType("application/json").content(json.writeValueAsString(Map.of("username","ch"+UUID.randomUUID().toString().replace("-","").substring(0,20),"title","Public channel")))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asText();}
    JsonNode send(JsonNode user,String chat,Map<String,?> body) throws Exception {return json.readTree(mvc.perform(post(base(chat)).header("Authorization",bearer(user)).contentType("application/json").content(json.writeValueAsString(body))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());}
    JsonNode upload(JsonNode user,String chat,String text,String filename,Long reply) throws Exception {var request=multipart(base(chat)).file(new MockMultipartFile("files",filename,"application/octet-stream",new byte[]{1,2,3,4})).param("text",text).header("Authorization",bearer(user)); if(reply!=null)request.param("replyToId",reply.toString()); return json.readTree(mvc.perform(request).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());}
    JsonNode forward(JsonNode user,String target,String source,long id) throws Exception {return json.readTree(mvc.perform(post(base(target)+"/forward").header("Authorization",bearer(user)).contentType("application/json").content(json.writeValueAsString(Map.of("sourceConversationId",source,"messageId",id)))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());}
    JsonNode pin(JsonNode user,String chat,long id,boolean value,int expected) throws Exception {return json.readTree(mvc.perform(put(base(chat)+"/"+id+"/pin").header("Authorization",bearer(user)).contentType("application/json").content(json.writeValueAsString(Map.of("pinned",value)))).andExpect(status().is(expected)).andReturn().getResponse().getContentAsString());}
    JsonNode markRead(JsonNode user,String chat,long id,int expected) throws Exception {return json.readTree(mvc.perform(put("/api/v1/conversations/"+chat+"/read-state").header("Authorization",bearer(user)).contentType("application/json").content(json.writeValueAsString(Map.of("lastReadMessageId",id)))).andExpect(status().is(expected)).andReturn().getResponse().getContentAsString());}
    JsonNode getMessage(JsonNode user,String chat,long id) throws Exception {return json.readTree(mvc.perform(get(base(chat)+"/"+id).header("Authorization",bearer(user))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());}
    void edit(JsonNode user,String chat,long id,String text) throws Exception {mvc.perform(put(base(chat)+"/"+id).header("Authorization",bearer(user)).contentType("application/json").content(json.writeValueAsString(Map.of("text",text)))).andExpect(status().isOk());}
    void deleteMessage(JsonNode user,String chat,long id) throws Exception {mvc.perform(delete(base(chat)+"/"+id).header("Authorization",bearer(user))).andExpect(status().isOk());}
    static String base(String chat){return "/api/v1/conversations/"+chat+"/messages";}
    static String bearer(JsonNode user){return "Bearer "+user.path("accessToken").asText();}
    static String userId(JsonNode user){return user.path("user").path("id").asText();}
}
