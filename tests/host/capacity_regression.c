#include "support.h"

static esp_err_t join_user(int fd, int user)
{
    char json[96];
    snprintf(json, sizeof(json), "{\"type\":\"join\",\"from\":\"user%d\",\"name\":\"Test\"}", user);
    assert(chat_sessions_ensure_slot(&ctx, fd));
    return dispatch(fd, json);
}

int main(void)
{
    reset();
    for (int i = 0; i < MAX_CLIENTS; i++) {
        assert(join_user(10 + i, i) == ESP_OK);
    }

    // A full room still needs one handshake to identify a returning user.
    assert(join_user(40, 0) == ESP_OK);
    assert(closes == 1 && !chat_sessions_is_joined(&ctx, 10));
    assert(chat_sessions_check_identity(&ctx, 40, "user0") == CHAT_IDENTITY_OK);
    assert(!chat_sessions_ensure_slot(&ctx, 41));
    assert(chat_sessions_remove_by_fd(&ctx, 10));
    assert(join_user(41, MAX_CLIENTS) != ESP_OK);
    assert(!chat_sessions_is_joined(&ctx, 41));
    assert(chat_sessions_remove_by_fd(&ctx, 41));
    assert(join_user(40, 0) == ESP_OK);
    assert(closes == 2);
    char *payload = chat_sessions_build_online_users_payload(&ctx);
    cJSON *presence = cJSON_Parse(payload);
    cJSON *users = cJSON_GetObjectItemCaseSensitive(presence, "to");
    users = cJSON_GetObjectItemCaseSensitive(users, "users");
    assert(cJSON_GetArraySize(users) == MAX_CLIENTS);
    assert(json_array_contains_string(users, "user0"));
    cJSON_Delete(presence);
    free(payload);

    chat_sessions_start_heartbeat(&ctx);
    sends = 0;
    now_s = HEARTBEAT_INTERVAL_S;
    schedule_sweep();
    run_work();
    assert(sends == MAX_CLIENTS);
    assert(chat_sessions_remove_by_fd(&ctx, 40));
    assert(join_user(42, MAX_CLIENTS) == ESP_OK);
    reset();

    chat_sessions_start_heartbeat(&ctx);
    for (int i = 0; i <= MAX_CLIENTS; i++) {
        assert(chat_sessions_ensure_slot(&ctx, 10 + i));
    }
    for (now_s = 1; now_s <= WS_JOIN_TIMEOUT_S; now_s++) {
        schedule_sweep();
        run_work();
    }
    assert(closes == MAX_CLIENTS + 1);
    reset();
    puts("Session capacity regressions passed: replacement, admission limit and heartbeat");
}
