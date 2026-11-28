// SPDX-License-Identifier: MIT

///|
/// lib/internal/reedsolomon/reedsolomon_structure_wbtest.mbt —— structure 交织黄金向量（S10 §6 T1-d）
/// 输入（LCG 确定性）与期望交织结果均由 scripts/gen-goldens.sh --emit-rs
/// 在参考侧 fast_qr 53e8c99 **实际计算**产出，严禁手抄；以 hex 串内联比对。
/// 真值点：每组的「消息区 + 纠错区」全长逐字节。
/// 覆盖：V05-Q / V10-Q 与 V07-H / V16-M / V03-Q 两组语料。

///|
test "t1d_structure_golden_v05-q__v10-q" {
  // v05q: V05-ECL2，data=62 字节，交织后 134 字节
  let got_v05q = structure(
    hex_bytes(
      "43554686572655c277320612066726f6f642077686f207265616c6c79206b6e6f77732077686572652068697320746f77656c206973210ec11ec11ec11ec",
    ),
    2,
    4,
  )
  let want_v05q = hex_ints(
    "43f6b64655f6e6f74642f77686077756577632c22686070655f27697c207863277265710325626ec0616521112c606ec06c78611679297ec2606321107ecd55794ebc7cc749f0b60b1052d3cd4ad73ca4c18f7b68593f17c4b3bdf9df221e5c8ee6af8864c289a1bc3ff7581e6ac9ad1bd526f110a0256a36c83a1a3f0206f78c0b227858dec",
  )
  let mut i_v05q = 0
  while i_v05q < want_v05q.length() {
    if got_v05q[i_v05q].to_int() != want_v05q[i_v05q] {
      fail(
        "v05q: structure byte " +
        i_v05q.to_string() +
        " got=" +
        got_v05q[i_v05q].to_int().to_string() +
        " want=" +
        want_v05q[i_v05q].to_string(),
      )
    }
    i_v05q += 1
  }
  // v10q: V10-ECL2，data=154 字节，交织后 346 字节
  let got_v10q = structure(
    hex_bytes(
      "71471d94ec8993c744bcd8cfcb3cc5a66819a8e6caa4e23b69bd418941da1edc4ed83613c682494c19e2740ea94a4f394920c6ae776db8be592551547a3428e1414d180a3571de14f241770bea0537b5dd78a93a16592a906bb244a8f2e6cb5a837eba11f2b0cb3609b3d85e48c5f4325cf848225fc0afc9d53e111e624a80604d4314c0b59687cb950f8f9e79e2ffc8fd789cfd0afbc080d0a0",
    ),
    2,
    9,
  )
  let want_v10q = hex_ints(
    "71e64925ea5a488747ca4c51058322cb1da41954377e5f9594e2e27ab5bac00fec3b7434dd11af8f89690e2878f2c99e93bda9e1a9b0d579c7414a413acb3ee244894f4d163611ffbc41391859091ec8d8da490a2ab362fdcf1e203590d84a78cbdcc6716b5e809c3c4eaedeb24860fdc5d8771444c54d0aa6366df2a8f443fb6813b841f23214c019c6be77e65cc080a882590bcbf8b5d096a05deeb61809cfe51cdb6554cfb8054b9b19710d1e817039404eda65e2820856a5ae76d582134cf813d5fbd7d6d1d6d51cfe59286421b35f8178dc63ebda1dffaa0c7ca52802a2614b81209334d6c0bebca891fd77d1027c55dcc322998bfb393389ea801a3c4df23464db291f8bb5bbaf203b4228340d2ab22ee4b975af6922076bf906a4ff1c84d1de2177855c84188c18ee9e571d4fab121ad33d79198842706403688aa49a4218f98bee6fde22e7ffe4b6c16f22fc8040d4f0b82792fa812f",
  )
  let mut i_v10q = 0
  while i_v10q < want_v10q.length() {
    if got_v10q[i_v10q].to_int() != want_v10q[i_v10q] {
      fail(
        "v10q: structure byte " +
        i_v10q.to_string() +
        " got=" +
        got_v10q[i_v10q].to_int().to_string() +
        " want=" +
        want_v10q[i_v10q].to_string(),
      )
    }
    i_v10q += 1
  }
}

///|
test "t1d_structure_golden_v07-h__v16-m__v03-q" {
  // v07h: V07-ECL3，data=66 字节，交织后 196 字节
  let got_v07h = structure(
    hex_bytes(
      "71471d94ec8993c744bcd8cfcb3cc5a66819a8e6caa4e23b69bd418941da1edc4ed83613c682494c19e2740ea94a4f394920c6ae776db8be592551547a3428e1414d",
    ),
    3,
    6,
  )
  let want_v07h = hex_ints(
    "713c414c7747c589196d1da641e2b89468da74beec191e0e5989a8dca92593e64e4a51c7cad84f5444a436397abce2134934d83bc62028cf6982c6e1cbbd49ae414d2cf07c0e62db2936a26748424a7662a5c3aa249124d186b3ae20d75339bca0f31cb76511aac41acd82410f6b2a6778072549ad516e4f4b4780871f440db1cd80871aed126fd35f369633d24f51c49c9297c02a27b7ebc60181f76bfc36ad9ba2323a1e7c14aee8e2484ac4758040be10f10b4e9af3f32ee7b5f6909ce17760cc103d",
  )
  let mut i_v07h = 0
  while i_v07h < want_v07h.length() {
    if got_v07h[i_v07h].to_int() != want_v07h[i_v07h] {
      fail(
        "v07h: structure byte " +
        i_v07h.to_string() +
        " got=" +
        got_v07h[i_v07h].to_int().to_string() +
        " want=" +
        want_v07h[i_v07h].to_string(),
      )
    }
    i_v07h += 1
  }
  // v16m: V16-ECL1，data=453 字节，交织后 733 字节
  let got_v16m = structure(
    hex_bytes(
      "71471d94ec8993c744bcd8cfcb3cc5a66819a8e6caa4e23b69bd418941da1edc4ed83613c682494c19e2740ea94a4f394920c6ae776db8be592551547a3428e1414d180a3571de14f241770bea0537b5dd78a93a16592a906bb244a8f2e6cb5a837eba11f2b0cb3609b3d85e48c5f4325cf848225fc0afc9d53e111e624a80604d4314c0b59687cb950f8f9e79e2ffc8fd789cfd0afbc080d0a0b14e83b7be0bd5741fae367b8aebce2d956336b5cf8efad19c64cf60d4ce95b01bd00b85fe7354e9d2732db74dadebe5e1473794dc9d8ad941ef664964cb5a47473bb30db7af027b26a952a2472b26106ce035d99f0ce46a8235870de78f583b2e2833a562d8170112e65d95f17ab6842dc7e6dc8ff5425b57cfea04d531c766c72f43a77606cb538fc306e7c2b5d21b1c9403f3256eda84b9554787a7cadf9f0be79b6a6b50564994d804f033f2b3ac32de4477d88fe6be9f5e56ecd471d7bef1e9f346bacff0bc1abc1108bb4a9210673e61c121729cdf0283ce8dd540e99c72cd0393db9ad1821808e487d2d5a51db14b1128772d35c1d95c69c1214c4c0f852b83aa44cb3075865334c6f1aa25ad0b9f0e0452d8e93b1d81dde031b038f1229a2be27078476c5d37bb",
    ),
    1,
    15,
  )
  let want_v16m = hex_ints(
    "714a44cbcf7b8fe7104c474fa8956026f59b674c1d39f20fd4a9426a3e0f9449e68fce525b6b6185ec20cb9e95a25750c12b89c65a79b047cf56218393ae83e21b2bea4972aac7777effd02604949c44446dbac80b10d5d8dfcbbcb811fd856c31040230d8bef278fee0c7f08375cf59b09c73356633ce86cb25cbfd54d9c7f28d533c51360ae99f2fb3d534c55409fbd20c43ac40c6a67ab3c073e4a732e9f16834d8802d6a76de9caa19285ed0b78206447225a8e148a04d35cb77cdade641c5b1ad8753d8030bca4df44eeb0d8f8f939fa4183283e5e7c3e6db0ee20a5cb7e18f06be9a043b35f8be4758e79fd1526971480b373bc25e82d8bdde22d5942eb55618e941145f74dc28d2ec083b89f2c01f9d331bd4e41d4141afae8aa51c718781da77c936d96294d7d2dd1e0bd57b41d803bed5e0dcea3e8aef17f3f1a5314e0511eb660125e91db0d8371ece49126ef3b13836b5622d64e6da464bf113dd4a95cb5d84ba1122c67880635a95b9cf289a82a9603647f155f0772b493a4db5477a47bc2de24c1643cf3bb6871a35701959148eb384a7bcc178e22ac0fa0d2dca11d9477490b5d1b7c7df085c6c0e6b969cafe69fbb695da9b2876402dc0b4ac1379221bb02ebebd8d31e272484253cf1f8641e3b2ba53bca7198e8b24f1925bfdd321f40ee4b47d68f45c8f098d6fcca757e65724769a0bd89a2239f6a79d7d86c7d2bc670cb48b8bf77d5e580d7d977292d5395127dd2cb2a399aa235e3f614870bb585ae836e15d6f619c4dcb4fe4060cfa131347123bf210f345aa87ea96f8e2c0128008f8ab50088484089b35ee33c2aad9798037fdcc7f909050101db89a5c0f8ad0c49680aa09bcf1ba75ac7a8d9db591515c4a41665808420ec03fb0a7cc278d39f20a9e23389cffd5801d3d41186118b17ce09514341589d4bce17228e823d7587c968d5bcc60b23f1020d3b3c1fccbc7dcde072631128ac8c341094a9ac82716d905bd6c2d1e46423d87832a9b91a477f3eaea490aa4d81",
  )
  let mut i_v16m = 0
  while i_v16m < want_v16m.length() {
    if got_v16m[i_v16m].to_int() != want_v16m[i_v16m] {
      fail(
        "v16m: structure byte " +
        i_v16m.to_string() +
        " got=" +
        got_v16m[i_v16m].to_int().to_string() +
        " want=" +
        want_v16m[i_v16m].to_string(),
      )
    }
    i_v16m += 1
  }
  // v03q: V03-ECL2，data=34 字节，交织后 70 字节
  let got_v03q = structure(
    hex_bytes(
      "71471d94ec8993c744bcd8cfcb3cc5a66819a8e6caa4e23b69bd418941da1edc4ed8",
    ),
    2,
    2,
  )
  let want_v03q = hex_ints(
    "711947a81de694caeca489e2933bc76944bdbc41d889cf41cbda3c1ec5dca64e68d8e2fc452de26bc91dee5d401cd2262b549d29258d6bf59bff38162e8d14a909a02f522ac9",
  )
  let mut i_v03q = 0
  while i_v03q < want_v03q.length() {
    if got_v03q[i_v03q].to_int() != want_v03q[i_v03q] {
      fail(
        "v03q: structure byte " +
        i_v03q.to_string() +
        " got=" +
        got_v03q[i_v03q].to_int().to_string() +
        " want=" +
        want_v03q[i_v03q].to_string(),
      )
    }
    i_v03q += 1
  }
}
