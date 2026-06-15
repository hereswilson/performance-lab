import { describe, expect, test } from "bun:test"
import {
  aggregateProcResources,
  parseProcNetTcp,
  parseProcStatus,
  parseProcStatParentPid,
  parseSmapsRollup,
} from "../../src/infrastructure/linux-proc-resource-collector"

describe("memory harness Linux proc resource collector", () => {
  test("parses process status counters", () => {
    expect(
      parseProcStatus(`
Name:\tbun
VmSize:\t  123456 kB
VmRSS:\t   45678 kB
Threads:\t7
`),
    ).toEqual({
      vm_size_bytes: 126_418_944,
      vm_rss_bytes: 46_774_272,
      thread_count: 7,
    })
  })

  test("parses smaps rollup counters", () => {
    expect(
      parseSmapsRollup(`
Rss:              1000 kB
Pss:               750 kB
Private_Dirty:     300 kB
Anonymous:         640 kB
`),
    ).toEqual({
      smaps_rss_bytes: 1_024_000,
      smaps_pss_bytes: 768_000,
      smaps_private_dirty_bytes: 307_200,
      smaps_anonymous_bytes: 655_360,
    })
  })

  test("counts socket states for target inodes", () => {
    expect(
      parseProcNetTcp(
        `
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:100B 0100007F:E7B2 01 00000000:00000000 00:00000000 00000000  1000        0 11111 1 0000000000000000
   1: 0100007F:100B 0100007F:E7B3 08 00000000:00000000 00:00000000 00000000  1000        0 22222 1 0000000000000000
   2: 0100007F:100B 0100007F:E7B4 0A 00000000:00000000 00:00000000 00000000  1000        0 33333 1 0000000000000000
`,
        new Set(["11111", "22222"]),
      ),
    ).toEqual({
      socket_count: 2,
      tcp_established: 1,
      tcp_close_wait: 1,
    })
  })

  test("parses parent pid from proc stat with spaces in command name", () => {
    expect(parseProcStatParentPid("123 (bun test worker) S 42 123 123 0 -1 4194560")).toBe(42)
  })

  test("aggregates root and descendant proc resource counters", () => {
    expect(
      aggregateProcResources(10, [
        {
          pid: 10,
          ppid: 1,
          fd_count: 3,
          socket_count: 1,
          tcp_established: 1,
          tcp_close_wait: 0,
          thread_count: 2,
          smaps_rss_bytes: 100,
          smaps_pss_bytes: 70,
          smaps_private_dirty_bytes: 30,
          smaps_anonymous_bytes: 20,
        },
        {
          pid: 11,
          ppid: 10,
          fd_count: 5,
          socket_count: 2,
          tcp_established: 1,
          tcp_close_wait: 1,
          thread_count: 3,
          smaps_rss_bytes: 200,
          smaps_pss_bytes: 140,
          smaps_private_dirty_bytes: 60,
          smaps_anonymous_bytes: 40,
        },
        {
          pid: 12,
          ppid: 11,
          fd_count: 7,
          socket_count: 3,
          tcp_established: 0,
          tcp_close_wait: 1,
          thread_count: 4,
          smaps_rss_bytes: 300,
          smaps_pss_bytes: 210,
          smaps_private_dirty_bytes: 90,
          smaps_anonymous_bytes: 60,
        },
        {
          pid: 99,
          ppid: 1,
          fd_count: 11,
          socket_count: 9,
          tcp_established: 9,
          tcp_close_wait: 9,
        },
      ]),
    ).toMatchObject({
      process_count: 3,
      child_process_count: 2,
      fd_count: 15,
      root_fd_count: 3,
      child_fd_count: 12,
      socket_count: 6,
      root_socket_count: 1,
      child_socket_count: 5,
      tcp_established: 2,
      root_tcp_established: 1,
      child_tcp_established: 1,
      tcp_close_wait: 2,
      root_tcp_close_wait: 0,
      child_tcp_close_wait: 2,
      thread_count: 9,
      root_thread_count: 2,
      child_thread_count: 7,
      smaps_rss_bytes: 600,
      root_smaps_rss_bytes: 100,
      child_smaps_rss_bytes: 500,
      smaps_private_dirty_bytes: 180,
      child_smaps_private_dirty_bytes: 150,
    })
  })
})
