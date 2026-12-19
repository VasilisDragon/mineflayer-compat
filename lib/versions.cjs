'use strict'

// PC protocol numbers and downloads.server.sha1 for the tested vanilla jars.
// 'modern' selects swing_animation instead of the older animation packet.
const versions = new Map([
  ['1.21.4', { protocol: 769, sha1: '4707d00eb834b446575d89a61a11b5d548d8c001', modern: false, java: 21 }],
  ['1.21.8', { protocol: 772, sha1: '6bce4ef400e4efaa63a13d5e6f6b500be969ef81', modern: false, java: 21 }],
  ['1.21.11', { protocol: 774, sha1: '64bb6d763bed0a9f1d632ec347938594144943ed', modern: false, java: 21 }],
  ['26.1', { protocol: 775, sha1: '3872a7f07a1a595e651aef8b058dfc2bb3772f46', modern: false, java: 25 }],
  ['26.4', { protocol: 778, sha1: '61082a6d523bb729ae1e775a0c3c74bdee576c27', modern: true, java: 25 }]
])

// Additional releases are verified only for the focused ground speed suite.
const liveVersions = new Map([
  ...versions,
  ['1.20.4', { protocol: 765, sha1: '8dd1a28015f51b1803213892b50b7b4fc76e594d', modern: false, java: 17 }],
  ['1.20.6', { protocol: 766, sha1: '145ff0858209bcfc164859ba735d4199aafa1eea', modern: false, java: 21 }],
  ['1.21.1', { protocol: 767, sha1: '59353fb40c36d304f2035d51e7d6e6baa98dc05c', modern: false, java: 21 }],
  ['26.2', { protocol: 776, sha1: '823e2250d24b3ddac457a60c92a6a941943fcd6a', modern: false, java: 25 }]
])

module.exports = { versions, liveVersions }
