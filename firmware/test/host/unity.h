// Shim Unity minimal agar test HydroCore bisa dijalankan dengan g++ biasa
// tanpa PlatformIO (lihat test/host/run_tests.sh). PlatformIO memakai Unity asli.
#pragma once
#include <math.h>
#include <stdio.h>

static int unity_failures = 0, unity_tests = 0, unity_cur_failed = 0;
static const char* unity_cur = "";

#define UNITY_FAIL_(msg)                                                         \
  do {                                                                           \
    printf("  FAIL %s:%d [%s] %s\n", __FILE__, __LINE__, unity_cur, msg);        \
    unity_cur_failed = 1;                                                        \
    return;                                                                      \
  } while (0)

#define TEST_ASSERT_TRUE(c) do { if (!(c)) UNITY_FAIL_("expected true: " #c); } while (0)
#define TEST_ASSERT_FALSE(c) do { if (c) UNITY_FAIL_("expected false: " #c); } while (0)
#define TEST_ASSERT_EQUAL(e, a) do { if ((e) != (a)) UNITY_FAIL_("expected " #e " == " #a); } while (0)
#define TEST_ASSERT_EQUAL_STRING(e, a) \
  do { if (strcmp((e), (a)) != 0) UNITY_FAIL_("string mismatch " #a); } while (0)
#define TEST_ASSERT_FLOAT_WITHIN(d, e, a) \
  do { if (!(fabs((double)(a) - (double)(e)) <= (d))) UNITY_FAIL_("float " #a " not within " #d " of " #e); } while (0)
#define TEST_ASSERT_TRUE_MESSAGE(c, m) TEST_ASSERT_TRUE(c)

#define UNITY_BEGIN() (unity_failures = 0, unity_tests = 0)
#define UNITY_END() \
  (printf("\n%d tests, %d failures\n", unity_tests, unity_failures), unity_failures)
#define RUN_TEST(fn)                                       \
  do {                                                     \
    unity_cur = #fn; unity_cur_failed = 0; unity_tests++;  \
    setUp(); fn(); tearDown();                             \
    if (unity_cur_failed) unity_failures++;                \
    else printf("  PASS %s\n", #fn);                       \
  } while (0)
